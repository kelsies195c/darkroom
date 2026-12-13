// The generative layers of the open photo: resolves each gen op's mask, runs it (removal on the device, fill on the
// server), caches the result, and composites all layers into the source the look renders on. One edit at a time.

import type { Img } from "@/engine/cpu";
import { cacheKey, getLayer, putLayer, type LayerSource, type Stored } from "./cache";
import { bbox, colorMatch, composite, cropFor, cutImg, cutMask, feather, grow, resampleMask, type Mask } from "./mask";
import { canonical, describe, refine, SCAN, union, type Found } from "./segments";

export type GenKind = "remove" | "fill";
export type LayerSpec = { i: number; kind: GenKind; mask: string; prompt: string; seed: number; strength: number };
export type Status = "waiting" | "working" | "done" | "error" | "needs-consent" | "needs-selection";
export type Chip = { id: string; word: string; area: number; picked: boolean };
export type LayerState = {
  spec: LayerSpec;
  status: Status;
  progress: string | null;
  source: LayerSource | null;
  ms: number;
  error: string | null;
  thumb: string | null;
  chips: Chip[];
  brushed: boolean;
  variations: { seed: number; thumb: string | null; status: Status }[];
};
export type Quota = { provider: "cloudflare" | "local" | null; model: string | null; edits: number; mine: number; resetsAt: string };
export type Snapshot = { layers: LayerState[]; quota: Quota | null; consent: boolean; context: string; busy: boolean };

type Deps = {
  /** the untouched preview pixels */
  base(): Img | null;
  /** the composited source to render the look on (null = the untouched photo) */
  apply(img: Img | null): void;
  flash(msg: string, tone?: "warn" | "info"): void;
};

type Done = Stored & { key: string };
type Prepared = { sample: string; kind: GenKind; mask: string; prompt: string; seed: number; file: string };

const CONSENT = "darkroom-gen-consent";
export const MODEL_LABEL = "FLUX.2 klein 4B";

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** the instruction the image model gets for one area of the crop */
export function editPrompt(kind: GenKind, mask: string, prompt: string): string {
  const what = canonical(mask);
  if (what === "all" || what === "selection" || !what) return `${prompt}. Keep the composition, framing, perspective and subjects the same. Photorealistic.`;
  return `Edit this photo: replace the ${what} with ${prompt.replace(/\.$/, "")}. Keep everything that is not ${what} exactly the same, with the same framing and perspective. Photorealistic.`;
}

async function toPng(img: Img): Promise<Blob> {
  const c = new OffscreenCanvas(img.w, img.h);
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.w, img.h), 0, 0);
  return c.convertToBlob({ type: "image/png" });
}
async function fromBlob(b: Blob): Promise<Img> {
  const bmp = await createImageBitmap(b);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext("2d")!;
  g.drawImage(bmp, 0, 0);
  bmp.close();
  const d = g.getImageData(0, 0, c.width, c.height);
  return { w: d.width, h: d.height, data: d.data };
}
async function thumbOf(img: Img, max = 160): Promise<string> {
  const s = Math.min(1, max / Math.max(img.w, img.h));
  const t = cutImg(img, { x: 0, y: 0, w: 1, h: 1 }, Math.max(1, Math.round(img.w * s)), Math.max(1, Math.round(img.h * s)));
  const c = new OffscreenCanvas(t.w, t.h);
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(t.data), t.w, t.h), 0, 0);
  const b = await c.convertToBlob({ type: "image/jpeg", quality: 0.8 });
  return new Promise((r) => {
    const fr = new FileReader();
    fr.onload = () => r(String(fr.result));
    fr.readAsDataURL(b);
  });
}

export class GenManager {
  private subs = new Set<() => void>();
  private snap: Snapshot = { layers: [], quota: null, consent: false, context: "", busy: false };
  private photo: { hash: string; sample?: string } | null = null;
  private specs: LayerSpec[] = [];
  private state = new Map<number, LayerState>();
  private results = new Map<string, Done>();
  private scans = new Map<string, Found>();
  private picks = new Map<number, Set<string> | null>();
  private brushes = new Map<number, Mask>();
  private queue: (() => Promise<void>)[] = [];
  private running = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private prepared: Promise<Prepared[]> | null = null;
  private vision: Promise<typeof import("./vision")> | null = null;
  private gen = 0;

  constructor(private deps: Deps) {
    if (typeof localStorage !== "undefined") this.snap.consent = localStorage.getItem(CONSENT) === "1";
  }

  subscribe = (f: () => void) => {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  };
  snapshot = () => this.snap;
  private emit() {
    const layers = this.specs.map((s) => this.state.get(s.i)).filter((x): x is LayerState => !!x);
    this.snap = { ...this.snap, layers, busy: this.running || this.queue.length > 0 };
    for (const f of this.subs) f();
  }
  private patch(i: number, p: Partial<LayerState>) {
    const s = this.state.get(i);
    if (!s) return;
    this.state.set(i, { ...s, ...p });
    this.emit();
  }
  private v() {
    return (this.vision ??= import("./vision"));
  }

  /** a new photo: forget layers, masks and the scan */
  setPhoto(hash: string, sample?: string) {
    this.gen++;
    this.photo = { hash, sample };
    this.specs = [];
    this.state.clear();
    this.scans.clear();
    this.picks.clear();
    this.brushes.clear();
    this.queue = [];
    this.snap = { ...this.snap, context: "" };
    this.emit();
    // if the word-mask model is already in this browser, describe the photo for the text model (on-device)
    void this.v()
      .then((v) => v.cached())
      .then((c) => (c.clipseg ? this.scanContext() : null))
      .catch(() => {});
  }

  /** "sky 31%, person ×3", once the photo has been scanned on the device */
  async scanContext(): Promise<string> {
    const base = this.deps.base();
    if (!base) return "";
    if (this.snap.context) return this.snap.context;
    const gen = this.gen;
    const found = await (await this.v()).scan(base, SCAN);
    if (gen !== this.gen) return "";
    for (const f of found) this.scans.set(f.word, f);
    this.snap = { ...this.snap, context: describe(found) };
    this.emit();
    return this.snap.context;
  }

  giveConsent() {
    localStorage.setItem(CONSENT, "1");
    this.snap = { ...this.snap, consent: true };
    for (const s of this.state.values()) if (s.status === "needs-consent") this.schedule(s.spec, true);
    this.emit();
  }

  async refreshQuota() {
    try {
      const q = (await (await fetch("/api/gen")).json()) as Quota;
      this.snap = { ...this.snap, quota: q };
      this.emit();
    } catch {}
  }

  /** every recipe evaluation: the gen ops as they are now */
  sync(specs: LayerSpec[]) {
    const prev = new Map(this.specs.map((s) => [s.i, s]));
    this.specs = specs;
    let recomposite = false;
    for (const s of specs) {
      const old = prev.get(s.i);
      if (!this.state.has(s.i)) this.state.set(s.i, { spec: s, status: "waiting", progress: null, source: null, ms: 0, error: null, thumb: null, chips: [], brushed: false, variations: [] });
      const same = old && old.kind === s.kind && norm(old.mask) === norm(s.mask) && norm(old.prompt) === norm(s.prompt) && old.seed === s.seed;
      if (!same) {
        if (old && norm(old.mask) !== norm(s.mask)) {
          this.picks.delete(s.i);
          this.brushes.delete(s.i);
        }
        this.state.set(s.i, { ...this.state.get(s.i)!, spec: s, status: "waiting", error: null });
        this.schedule(s);
      } else if (old.strength !== s.strength) {
        this.state.set(s.i, { ...this.state.get(s.i)!, spec: s });
        recomposite = true;
      }
    }
    for (const i of [...this.state.keys()]) if (!specs.some((s) => s.i === i)) this.state.delete(i);
    if (!specs.length || recomposite || specs.length !== prev.size) this.compose();
    if (specs.some((s) => s.kind === "fill") && !this.snap.quota) void this.refreshQuota();
    this.emit();
  }

  private schedule(spec: LayerSpec, now = false) {
    if (this.timer) clearTimeout(this.timer);
    const run = () => {
      this.queue.push(() => this.run(spec));
      void this.pump();
    };
    // typing a prompt or dragging a seed settles first; a fresh look runs at once
    if (now) run();
    else this.timer = setTimeout(run, 250);
  }

  private async pump() {
    if (this.running) return;
    this.running = true;
    this.emit();
    while (this.queue.length) {
      const job = this.queue.shift()!;
      try {
        await job();
      } catch {}
    }
    this.running = false;
    this.emit();
  }

  // ---------------------------------------------------------------------------------------------------------------

  private maskKey(i: number, spec: LayerSpec) {
    const picked = this.picks.get(i);
    const brush = this.brushes.get(i);
    return `${spec.mask}|${picked ? [...picked].sort().join(",") : "*"}|${brush ? brush.data.reduce((a, v, k) => (a + v * (k % 97)) % 1e9, 0) : ""}`;
  }

  /** the layer's mask at the preview's size (255 = edit), or a reason it can't be made */
  private async resolveMask(spec: LayerSpec, base: Img): Promise<Mask | string> {
    const brush = this.brushes.get(spec.i);
    if (brush) return brush;
    const word = canonical(spec.mask);
    if (word === "all") return { w: base.w, h: base.h, data: new Uint8Array(base.w * base.h).fill(255) };
    if (word === "selection" || !word) return "selection";
    let f = this.scans.get(word);
    if (!f) {
      const [found] = await (await this.v()).scan(base, [word], (t) => this.patch(spec.i, { progress: t }));
      f = found;
      this.scans.set(word, f);
    }
    const picked = this.picks.get(spec.i);
    const list = f.blobs.filter((b) => !picked || picked.has(b.id));
    this.patch(spec.i, { chips: f.blobs.map((b) => ({ id: b.id, word: b.word, area: b.area, picked: !picked || picked.has(b.id) })) });
    if (!list.length) return f.blobs.length ? "none-picked" : `no-${word}`;
    const soft = resampleMask(union(list, f.prob.w, f.prob.h), base.w, base.h);
    if (spec.kind === "fill") {
      // a fill replaces a region (a sky): snap the soft mask to the photo's edges
      const r = refine(soft, base, Math.max(4, Math.round(base.w / 256)), 0.003);
      for (let i = 0; i < r.data.length; i++) r.data[i] = r.data[i] >= 110 ? 255 : r.data[i] < 40 ? 0 : r.data[i];
      return r;
    }
    // a removal must cover the whole object and a little of its shadow and halo
    for (let i = 0; i < soft.data.length; i++) soft.data[i] = soft.data[i] >= 90 ? 255 : 0;
    return grow(soft, Math.max(2, Math.round(base.w / 160)));
  }

  private async loadPrepared(spec: LayerSpec): Promise<Stored | null> {
    const sample = this.photo?.sample;
    if (!sample || spec.kind !== "fill") return null;
    this.prepared ??= fetch("/prepared/index.json")
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => []);
    const hit = (await this.prepared).find((p) => p.sample === sample && p.kind === spec.kind && norm(p.mask) === norm(spec.mask) && norm(p.prompt) === norm(spec.prompt) && p.seed === spec.seed);
    if (!hit) return null;
    try {
      const meta = (await (await fetch(`/prepared/${hit.file}.json`)).json()) as { rect: Stored["rect"]; ms: number };
      const [patch, mask] = await Promise.all([fetch(`/prepared/${hit.file}.webp`).then((r) => r.blob()).then(fromBlob), fetch(`/prepared/${hit.file}-mask.png`).then((r) => r.blob()).then(fromBlob)]);
      const m = new Uint8Array(mask.w * mask.h);
      for (let i = 0; i < m.length; i++) m[i] = mask.data[i * 4];
      return { rect: meta.rect, patch, mask: { w: mask.w, h: mask.h, data: m }, source: "prepared", ms: meta.ms, model: MODEL_LABEL };
    } catch {
      return null;
    }
  }

  private async run(spec: LayerSpec) {
    const cur = this.specs.find((s) => s.i === spec.i);
    if (!cur || cur.seed !== spec.seed || cur.prompt !== spec.prompt || cur.mask !== spec.mask || cur.kind !== spec.kind) return;
    const base = this.deps.base();
    if (!base || !this.photo) return;
    const gen = this.gen;
    const t0 = performance.now();
    this.patch(spec.i, { status: "working", error: null, progress: spec.kind === "remove" ? "Finding it…" : "Finding the area…" });
    try {
      const model = spec.kind === "remove" ? "migan-v2" : MODEL_LABEL;
      const key = await cacheKey({ photo: this.photo.hash, kind: spec.kind, mask: this.maskKey(spec.i, spec), prompt: spec.prompt, seed: spec.seed, model });
      let done = this.results.get(key) ?? null;
      if (!done) {
        const stored = await getLayer(key);
        if (stored) done = { ...stored, key };
      }
      if (!done) {
        const prep = !this.brushes.has(spec.i) && !this.picks.get(spec.i) ? await this.loadPrepared(spec) : null;
        if (prep) {
          done = { ...prep, key };
          // the chips still come from the device scan, when it's around
        }
      }
      if (!done) {
        const mask = await this.resolveMask(spec, base);
        if (gen !== this.gen) return;
        if (typeof mask === "string") {
          const word = canonical(spec.mask);
          const msg =
            mask === "selection"
              ? "Paint over what to change, then press Use selection."
              : mask === "none-picked"
                ? "No areas picked. Pick one above, or paint."
                : `Couldn't find “${word}” in this photo. Paint over it instead.`;
          this.patch(spec.i, { status: "needs-selection", progress: null, error: msg });
          return;
        }
        const box = bbox(mask, 32);
        if (!box) {
          this.patch(spec.i, { status: "needs-selection", progress: null, error: "The area is empty. Paint over what to change." });
          return;
        }
        done = spec.kind === "remove" ? await this.remove(spec, base, mask, box, key) : await this.fill(spec, base, mask, box, key);
        if (!done) return;
        void putLayer(key, { rect: done.rect, patch: done.patch, mask: done.mask, source: done.source, ms: done.ms, model: done.model });
      }
      if (gen !== this.gen) return;
      this.results.set(key, done);
      this.patch(spec.i, { status: "done", progress: null, source: done.source, ms: done.ms || Math.round(performance.now() - t0), thumb: await thumbOf(done.patch) });
      this.compose();
    } catch (e) {
      if (gen !== this.gen) return;
      this.patch(spec.i, { status: "error", progress: null, error: e instanceof Error ? e.message : "The edit failed." });
    }
  }

  private async remove(spec: LayerSpec, base: Img, mask: Mask, box: NonNullable<ReturnType<typeof bbox>>, key: string): Promise<Done> {
    const t0 = performance.now();
    const crop = cropFor(box, base.w, base.h, 0.3, 1024, 128);
    const img = cutImg(base, crop.rect, crop.outW, crop.outH);
    const hole = cutMask(mask, crop.rect, crop.outW, crop.outH);
    for (let i = 0; i < hole.data.length; i++) hole.data[i] = hole.data[i] >= 128 ? 255 : 0;
    const patch = await (await this.v()).inpaint(img, hole, (t) => this.patch(spec.i, { progress: t }));
    return { key, rect: crop.rect, patch, mask: feather(grow(hole, 2), 6), source: "device", ms: Math.round(performance.now() - t0), model: "migan-v2" };
  }

  private async fill(spec: LayerSpec, base: Img, mask: Mask, box: NonNullable<ReturnType<typeof bbox>>, key: string): Promise<Done | null> {
    if (!this.snap.consent) {
      this.patch(spec.i, { status: "needs-consent", progress: null, error: null });
      return null;
    }
    const whole = canonical(spec.mask) === "all";
    const crop = whole ? cropFor(null, base.w, base.h) : cropFor(box, base.w, base.h, 0.35);
    const img = cutImg(base, crop.rect, crop.outW, crop.outH);
    this.patch(spec.i, { progress: "Sending the crop to the image model…" });
    const fd = new FormData();
    fd.append("image", await toPng(img), "crop.png");
    fd.append("prompt", editPrompt(spec.kind, spec.mask, spec.prompt));
    fd.append("seed", String(spec.seed));
    const up = (v: number) => Math.min(1024, Math.round((v * 2) / 16) * 16);
    fd.append("width", String(up(crop.outW)));
    fd.append("height", String(up(crop.outH)));
    fd.append("consent", "1");
    const res = await fetch("/api/gen", { method: "POST", body: fd });
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
      if (j.code === "quota") void this.refreshQuota();
      throw new Error(j.error || `The image model failed (${res.status}).`);
    }
    const provider = res.headers.get("X-Gen-Provider") === "local" ? "local" : "workers-ai";
    const ms = Number(res.headers.get("X-Gen-Ms")) || 0;
    const left = Number(res.headers.get("X-Gen-Left"));
    if (this.snap.quota && Number.isFinite(left)) this.snap = { ...this.snap, quota: { ...this.snap.quota, mine: left, edits: Math.max(0, this.snap.quota.edits - 1) } };
    const raw = await fromBlob(await res.blob());
    // compare at the result's size: the original crop and the mask, scaled up to it
    const origUp = cutImg(base, crop.rect, raw.w, raw.h);
    const m = cutMask(mask, crop.rect, raw.w, raw.h);
    const patch = colorMatch(raw, origUp, grow(m, Math.round(raw.w / 64)));
    return { key, rect: crop.rect, patch, mask: whole ? m : feather(m, Math.max(2, Math.round(raw.w / 200))), source: provider, ms, model: MODEL_LABEL };
  }

  // ---------------------------------------------------------------------------------------------------------------

  /** the finished layers, in recipe order, composited onto `img` (in place): the preview, or the full-size export */
  compositeOnto(img: Img) {
    for (const s of this.specs) {
      const d = this.doneFor(s.i);
      if (d) composite(img, d.patch, d.mask, d.rect, s.strength);
    }
    return img;
  }
  get hasLayers() {
    return this.doneKeys.size > 0;
  }
  private doneKeys = new Map<number, string>();
  private doneFor(i: number) {
    const k = this.doneKeys.get(i);
    return k ? this.results.get(k) : undefined;
  }

  private composeN = 0;
  private compose() {
    const base = this.deps.base();
    if (!base) return;
    const n = ++this.composeN;
    // map each finished layer to its current result
    this.doneKeys.clear();
    void Promise.all(
      this.specs.map(async (s) => {
        if (!this.photo) return;
        const model = s.kind === "remove" ? "migan-v2" : MODEL_LABEL;
        const key = await cacheKey({ photo: this.photo.hash, kind: s.kind, mask: this.maskKey(s.i, s), prompt: s.prompt, seed: s.seed, model });
        if (this.results.has(key)) this.doneKeys.set(s.i, key);
      }),
    ).then(() => {
      if (n !== this.composeN) return;
      if (!this.doneKeys.size) return this.deps.apply(null);
      const out = { w: base.w, h: base.h, data: new Uint8ClampedArray(base.data) };
      this.deps.apply(this.compositeOnto(out));
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // From the rack: pick which of the found areas to edit, paint a selection, ask for variations.

  pick(i: number, id: string) {
    const st = this.state.get(i);
    if (!st) return;
    const cur = this.picks.get(i) ?? new Set(st.chips.map((c) => c.id));
    const next = new Set(cur);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.picks.set(i, next.size === st.chips.length ? null : next);
    this.patch(i, { chips: st.chips.map((c) => ({ ...c, picked: next.has(c.id) })) });
    this.schedule(st.spec);
  }

  /** the current mask of a layer (to start a brush from), at the preview's size */
  async currentMask(i: number): Promise<Mask | null> {
    const base = this.deps.base();
    const st = this.state.get(i);
    if (!base || !st) return null;
    const m = await this.resolveMask(st.spec, base).catch(() => null);
    return m && typeof m !== "string" ? m : { w: base.w, h: base.h, data: new Uint8Array(base.w * base.h) };
  }

  useBrush(i: number, mask: Mask | null) {
    const st = this.state.get(i);
    if (!st) return;
    if (mask) this.brushes.set(i, mask);
    else this.brushes.delete(i);
    this.patch(i, { brushed: !!mask });
    this.schedule(st.spec, true);
  }

  /** results for other seeds, for the Variations grid (each is one more edit for a fill) */
  async variations(i: number, seeds: number[]) {
    const st = this.state.get(i);
    if (!st) return;
    this.patch(i, { variations: seeds.map((seed) => ({ seed, thumb: null, status: "waiting" as Status })) });
    for (const seed of seeds) {
      const spec = { ...st.spec, seed };
      const base = this.deps.base();
      if (!base || !this.photo) return;
      const model = spec.kind === "remove" ? "migan-v2" : MODEL_LABEL;
      const key = await cacheKey({ photo: this.photo.hash, kind: spec.kind, mask: this.maskKey(i, spec), prompt: spec.prompt, seed, model });
      let d = this.results.get(key) ?? null;
      try {
        if (!d) {
          const stored = await getLayer(key);
          if (stored) d = { ...stored, key };
        }
        if (!d) {
          const mask = await this.resolveMask(spec, base);
          if (typeof mask === "string") return;
          const box = bbox(mask, 32);
          if (!box) return;
          d = spec.kind === "fill" ? await this.fill(spec, base, mask, box, key) : null;
          if (!d) return;
          void putLayer(key, { rect: d.rect, patch: d.patch, mask: d.mask, source: d.source, ms: d.ms, model: d.model });
        }
        this.results.set(key, d);
        const thumb = await thumbOf(d.patch);
        const now = this.state.get(i);
        if (now) this.patch(i, { variations: now.variations.map((v) => (v.seed === seed ? { ...v, thumb, status: "done" } : v)) });
      } catch (e) {
        const now = this.state.get(i);
        if (now) this.patch(i, { variations: now.variations.map((v) => (v.seed === seed ? { ...v, status: "error" } : v)) });
        this.deps.flash(e instanceof Error ? e.message : "A variation failed.", "warn");
        return;
      }
    }
  }
}
