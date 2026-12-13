// The generative layers of the open photo: resolves each gen op's mask, runs it (removal on the device, or on the local
// GPU when one is connected; fill on the local GPU), caches the result, and composites all layers into the source the
// look renders on. One edit at a time.

import type { Img } from "@/engine/cpu";
import { cacheKey, getLayer, putLayer, type LayerSource, type Stored } from "./cache";
import { bbox, composite, cropFor, cutImg, cutMask, feather, fillSize, grow, dropStray, raiseAbove, resampleMask, type Mask } from "./mask";
import { blobs, canonical, describe, parseMask, refine, SCAN, union, type Found } from "./segments";

export type GenKind = "remove" | "fill";
export type LayerSpec = { i: number; kind: GenKind; mask: string; prompt: string; seed: number; strength: number };
export type Status = "waiting" | "working" | "done" | "error" | "needs-endpoint" | "needs-selection";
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
/** is a local GPU endpoint connected to this server, and a live text model */
export type Endpoint = { local: boolean; model: string; live?: boolean };
/** neither a live text model nor a GPU (the hosted demo): only recorded results, no model runs in the browser either */
export const replayOnly = (e: Endpoint | null) => !!e && !e.local && !e.live;
export type Snapshot = { layers: LayerState[]; endpoint: Endpoint | null; context: string; busy: boolean };

type Deps = {
  /** the untouched preview pixels */
  base(): Img | null;
  /** the composited source to render the look on (null = the untouched photo) */
  apply(img: Img | null): void;
  flash(msg: string, tone?: "warn" | "info"): void;
};

/** a finished result, with what made it (for recording sample fills) */
type Done = Stored & { key: string; spec?: { kind: GenKind; mask: string; prompt: string; seed: number } };
/** a fill recorded on a local GPU for a sample photo (public/recorded/) */
export type Recorded = { sample: string; mask: string; prompt: string; seed: number; file: string; rect: Stored["rect"]; ms: number; kind?: GenKind; chips?: Omit<Chip, "picked">[] };

export const MODEL_LABEL = "FLUX.2 klein 4B";

/** what made a result, in its cache key: change one when its pipeline changes, so old results don't come back */
export const KEY_MODEL = {
  fill: "flux2-klein-4b-q4/768-1024/sam/v3",
  removeLocal: "flux2-klein-4b-q4/remove/v1",
  removeDevice: "migan-v2/r2",
} as const;

/** where a removal runs: on the local GPU when one is connected, else in the browser */
export function removalRoute(endpoint: Endpoint | null): "local" | "device" {
  return endpoint?.local ? "local" : "device";
}

/** is a local GPU endpoint connected (GET /api/gen); anything else counts as no */
export async function fetchEndpoint(fetcher: typeof fetch = fetch): Promise<Endpoint> {
  try {
    const r = await fetcher("/api/gen");
    const j = r.ok ? ((await r.json()) as Partial<Endpoint>) : null;
    return { local: !!j?.local, model: j?.model ?? MODEL_LABEL, live: !!j?.live };
  } catch {
    return { local: false, model: MODEL_LABEL, live: false };
  }
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** the instruction the image model gets for one area of the crop */
export function editPrompt(kind: GenKind, mask: string, prompt: string): string {
  const { word: what, invert } = parseMask(mask);
  const p = prompt.replace(/\.$/, "");
  if (what === "all" || what === "selection" || !what) return `${p}. Keep the composition, framing, perspective and subjects the same. Photorealistic.`;
  if (invert) return `Edit this photo: keep the ${what} exactly as it is and change everything around it to ${p}. Same framing and perspective. Photorealistic.`;
  if (kind === "remove") return removePrompt(mask);
  if (parseMask(mask).above) return `Edit this photo: on the ${what}, show ${p}. Keep everything else exactly the same, with the same framing and perspective. Photorealistic.`;
  return `Edit this photo: where the ${what} is, show ${p}. Keep everything that is not ${what} exactly the same, with the same framing and perspective. Photorealistic.`;
}

/** a removal on the local GPU: continue what is behind, add nothing */
export function removePrompt(mask: string): string {
  const word = canonical(mask);
  const thing = word === "person" ? "people" : mask.replace(/\s+/g, " ").trim().toLowerCase();
  return `Edit this photo: remove the ${thing} completely. Where they were, show only the empty background that continues around them: the same bare ground, pavement, road, walls or floor, in the same light, as if nothing had ever stood there. Keep everything else exactly the same, with the same framing and perspective. Photorealistic.`;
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
/** the photo with this one result in it, small: what picking it will look like */
async function thumbOf(base: Img, d: Stored, max = 220): Promise<string> {
  const s = Math.min(1, max / Math.max(base.w, base.h));
  const t = cutImg(base, { x: 0, y: 0, w: 1, h: 1 }, Math.max(1, Math.round(base.w * s)), Math.max(1, Math.round(base.h * s)));
  composite(t, d.patch, d.mask, d.rect, 1);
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
  private snap: Snapshot = { layers: [], endpoint: null, context: "", busy: false };
  private photo: { hash: string; sample?: string } | null = null;
  private specs: LayerSpec[] = [];
  private state = new Map<number, LayerState>();
  private results = new Map<string, Done>();
  private scans = new Map<string, Found>();
  private picks = new Map<number, Set<string> | null>();
  private brushes = new Map<number, Mask>();
  private queue: (() => Promise<void>)[] = [];
  private running = false;
  private timers = new Map<number, ReturnType<typeof setTimeout>>();
  private recorded: Promise<Recorded[]> | null = null;
  private vision: Promise<typeof import("./vision")> | null = null;
  private gen = 0;

  constructor(private deps: Deps) {}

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
    // if the word-mask model is already in this browser, describe the photo for the text model (on-device);
    // never on the replay-only demo, where nothing runs a model
    void this.endpoint()
      .then((e) => (replayOnly(e) ? Promise.reject() : this.v()))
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

  async refreshEndpoint() {
    this.endpointP = fetchEndpoint();
    this.snap = { ...this.snap, endpoint: await this.endpointP };
    this.emit();
  }
  private endpointP: Promise<Endpoint> | null = null;
  private endpoint(): Promise<Endpoint> {
    if (!this.endpointP) void this.refreshEndpoint();
    return this.endpointP!;
  }
  /** the cache key's model part for a spec, given where it runs */
  private async keyModel(kind: GenKind): Promise<string> {
    if (kind === "fill") return KEY_MODEL.fill;
    return removalRoute(await this.endpoint()) === "local" ? KEY_MODEL.removeLocal : KEY_MODEL.removeDevice;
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
    if (specs.length && !this.endpointP) void this.refreshEndpoint();
    this.emit();
  }

  private schedule(spec: LayerSpec, now = false) {
    clearTimeout(this.timers.get(spec.i));
    this.timers.delete(spec.i);
    const run = () => {
      this.queue.push(() => this.run(spec));
      void this.pump();
    };
    // typing a prompt or dragging a seed settles first; a fresh look runs at once
    if (now) run();
    else this.timers.set(spec.i, setTimeout(run, 250));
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
    const { word, invert, above } = parseMask(spec.mask);
    if (word === "all") return { w: base.w, h: base.h, data: new Uint8Array(base.w * base.h).fill(255) };
    if (word === "selection" || !word) return "selection";
    // a removal looks closely (small, distant things); a fill's area is usually large (a sky, a table)
    const fine = spec.kind === "remove";
    const sk = `${word}:${fine ? "fine" : "fill"}`;
    let f = this.scans.get(sk);
    if (!f) {
      const v = await this.v();
      const onProgress = (t: string | null) => this.patch(spec.i, { progress: t });
      if (fine) f = await v.scanFine(base, word, onProgress);
      else {
        // a region to repaint (a sky down to the peaks): a lower bar than the photo summary, then edge-snapped below
        const found = this.scans.get(word) ?? (await v.scan(base, [word], onProgress))[0];
        const bl = blobs(found.prob, word, 60, 0.002);
        f = { ...found, blobs: bl, area: bl.reduce((a, x) => a + x.area, 0) };
      }
      this.scans.set(sk, f);
    }
    const picked = this.picks.get(spec.i);
    const list = f.blobs.filter((b) => !picked || picked.has(b.id));
    this.patch(spec.i, { chips: f.blobs.map((b) => ({ id: b.id, word: b.word, area: b.area, picked: !picked || picked.has(b.id) })) });
    if (!list.length) return f.blobs.length ? "none-picked" : `no-${word}`;
    const soft = resampleMask(union(list, f.prob.w, f.prob.h), base.w, base.h);
    if (spec.kind === "fill") {
      // a fill replaces a region (a sky): SlimSAM traces each area's exact outline; without it, snap CLIPSeg's soft
      // mask to the photo's edges. SAM's islands the word model doesn't back (a pale quarry on a hill read as "sky")
      // are dropped, or the fill paints a dark cloud there.
      let r = await (await this.v())
        .samRefine(base, list, (t) => this.patch(spec.i, { progress: t }))
        .then((m) => dropStray(m, f.prob, 60))
        .then((m) => (m.data.some((v) => v) ? m : null))
        .catch(() => null);
      if (!r) {
        r = refine(soft, base, Math.max(4, Math.round(base.w / 256)), 0.003);
        for (let i = 0; i < r.data.length; i++) r.data[i] = r.data[i] >= 110 ? 255 : r.data[i] < 40 ? 0 : r.data[i];
      }
      // reach a few px past the edge, so no ring of the old background (grass, hedge) stays around the subject
      const reach = Math.max(2, Math.round(base.w / 400));
      // something put on a surface stands on it and rises above it: the surface and the space above it
      if (above) return raiseAbove(grow(r, reach), Math.round(base.h * 0.3));
      if (!invert) return grow(r, reach);
      const keep = grow(r, -reach);
      for (let i = 0; i < keep.data.length; i++) keep.data[i] = 255 - keep.data[i];
      return keep;
    }
    if (invert) return "invert-remove";
    // a removal must cover the whole object and a little of its shadow and halo
    for (let i = 0; i < soft.data.length; i++) soft.data[i] = soft.data[i] >= 90 ? 255 : 0;
    return grow(soft, Math.max(2, Math.round(base.w / 160)));
  }

  /** the recorded fills of the open sample photo */
  recordings(): Promise<Recorded[]> {
    const sample = this.photo?.sample;
    if (!sample) return Promise.resolve([]);
    this.recorded ??= fetch("/recorded/index.json")
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => []);
    return this.recorded.then((all) => all.filter((r) => r.sample === sample));
  }

  private async recordingFor(spec: LayerSpec): Promise<Recorded | undefined> {
    return (await this.recordings()).find((r) => (r.kind ?? "fill") === spec.kind && norm(r.mask) === norm(spec.mask) && norm(r.prompt) === norm(spec.prompt) && r.seed === spec.seed);
  }

  /** a recorded result's area chips: recorded with it, or (older fill recordings) one chip for its whole area */
  private async recordedChips(spec: LayerSpec, d: Stored): Promise<Chip[]> {
    const rec = await this.recordingFor(spec);
    if (rec?.chips?.length) return rec.chips.map((c) => ({ ...c, picked: true }));
    let on = 0;
    for (const v of d.mask.data) on += v / 255;
    const area = (on / (d.mask.w * d.mask.h)) * d.rect.w * d.rect.h;
    return [{ id: "rec", word: parseMask(spec.mask).word || spec.mask, area, picked: true }];
  }

  private async loadRecorded(spec: LayerSpec): Promise<Stored | null> {
    // ?fresh: run everything on the local GPU (scripts/record-fills.cjs re-records)
    if (typeof location !== "undefined" && new URLSearchParams(location.search).has("fresh")) return null;
    // recorded removals are for the replay-only demo; anywhere else a removal runs (in the browser or on the GPU)
    if (spec.kind === "remove" && !replayOnly(await this.endpoint())) return null;
    const hit = await this.recordingFor(spec);
    if (!hit) return null;
    const img = (url: string) => fetch(url).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(url)))).then(fromBlob);
    const [patch, mask] = await Promise.all([img(`/recorded/${hit.file}.webp`), img(`/recorded/${hit.file}-mask.png`)]);
    const m = new Uint8Array(mask.w * mask.h);
    for (let i = 0; i < m.length; i++) m[i] = mask.data[i * 4];
    return { rect: hit.rect, patch, mask: { w: mask.w, h: mask.h, data: m }, source: "recorded", ms: hit.ms, model: MODEL_LABEL };
  }

  /** every fill made on the local GPU in this session, with what made it (scripts/record-fills.cjs) */
  localFills(): (Stored & { spec: NonNullable<Done["spec"]> })[] {
    return [...this.results.values()].filter((d): d is Done & { spec: NonNullable<Done["spec"]> } => d.source === "local" && !!d.spec);
  }

  /** a finished layer */
  layerData(i: number): Stored | null {
    const d = this.doneFor(i);
    return d ? { rect: d.rect, patch: d.patch, mask: d.mask, source: d.source, ms: d.ms, model: d.model } : null;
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
      const model = await this.keyModel(spec.kind);
      const key = await cacheKey({ photo: this.photo.hash, kind: spec.kind, mask: this.maskKey(spec.i, spec), prompt: spec.prompt, seed: spec.seed, model });
      let done = this.results.get(key) ?? null;
      if (!done) {
        const stored = await getLayer(key);
        if (stored) done = { ...stored, key };
      }
      if (!done) {
        // a sample photo replays the fills recorded on a local GPU (labelled as recorded)
        const rec = !this.brushes.has(spec.i) && !this.picks.get(spec.i) ? await this.loadRecorded(spec).catch(() => null) : null;
        if (rec) done = { ...rec, key };
      }
      if (!done && replayOnly(await this.endpoint())) {
        this.patch(spec.i, { status: "needs-endpoint", progress: null, error: null });
        return;
      }
      if (!done) {
        const mask = await this.resolveMask(spec, base);
        if (gen !== this.gen) return;
        if (typeof mask === "string") {
          const word = parseMask(spec.mask).word;
          const msg =
            mask === "selection"
              ? "Paint over what to change, then press Use selection."
              : mask === "none-picked"
                ? "No areas picked. Pick one above, or paint."
                : mask === "invert-remove"
                  ? "Removal takes a thing to remove, not everything around it. Paint over it instead."
                  : `Couldn't find “${word}” in this photo. Paint over it instead.`;
          this.patch(spec.i, { status: "needs-selection", progress: null, error: msg });
          return;
        }
        const box = bbox(mask, 32);
        if (!box) {
          this.patch(spec.i, { status: "needs-selection", progress: null, error: "The area is empty. Paint over what to change." });
          return;
        }
        if (spec.kind === "fill") done = await this.fill(spec, base, mask, box, key);
        else if (model === KEY_MODEL.removeLocal) {
          done = await this.removeOnGpu(spec, base, mask, box, key);
          // the GPU went away: remove it on the device instead (its own cache key)
          if (!done && gen === this.gen) {
            const k2 = await cacheKey({ photo: this.photo.hash, kind: spec.kind, mask: this.maskKey(spec.i, spec), prompt: spec.prompt, seed: spec.seed, model: KEY_MODEL.removeDevice });
            done = await this.remove(spec, base, mask, box, k2);
          }
        } else done = await this.remove(spec, base, mask, box, key);
        if (!done) return;
        void putLayer(done.key, { rect: done.rect, patch: done.patch, mask: done.mask, source: done.source, ms: done.ms, model: done.model });
      }
      if (gen !== this.gen) return;
      // from the cache: the area chips still come from this photo's scan, when there is one
      const { word } = parseMask(spec.mask);
      const scanned = this.scans.get(`${word}:${spec.kind === "remove" ? "fine" : "fill"}`);
      const picked = this.picks.get(spec.i);
      if (scanned && !this.state.get(spec.i)?.chips.length) this.patch(spec.i, { chips: scanned.blobs.map((b) => ({ id: b.id, word: b.word, area: b.area, picked: !picked || picked.has(b.id) })) });
      else if (done.source === "recorded" && !this.state.get(spec.i)?.chips.length) this.patch(spec.i, { chips: await this.recordedChips(spec, done) });
      done.spec ??= { kind: spec.kind, mask: spec.mask, prompt: spec.prompt, seed: spec.seed };
      this.results.set(done.key, done);
      this.patch(spec.i, { status: "done", progress: null, source: done.source, ms: done.ms || Math.round(performance.now() - t0), thumb: await thumbOf(base, done) });
      this.compose();
      // a result from the cache on a fresh page has no scan yet: find the areas afterwards, so the chips are there
      if (!scanned && done.source !== "recorded" && !this.brushes.has(spec.i) && parseMask(spec.mask).word !== "all")
        void this.resolveMask(spec, base)
          .then(() => gen === this.gen && this.patch(spec.i, { progress: null }))
          .catch(() => {});
    } catch (e) {
      if (gen !== this.gen) return;
      this.patch(spec.i, { status: "error", progress: null, error: e instanceof Error ? e.message : "The edit failed." });
    }
  }

  /** each area is removed on its own small crop (MI-GAN does best on small holes, and it's faster), one after the
   *  other on a working copy; the layer is the union box of the result */
  private async remove(spec: LayerSpec, base: Img, mask: Mask, box: NonNullable<ReturnType<typeof bbox>>, key: string): Promise<Done> {
    const t0 = performance.now();
    const v = await this.v();
    const work: Img = { w: base.w, h: base.h, data: new Uint8ClampedArray(base.data) };
    const s = Math.min(1, 512 / Math.max(base.w, base.h));
    const parts = blobs(resampleMask(mask, Math.max(1, Math.round(base.w * s)), Math.max(1, Math.round(base.h * s))), "area", 128, 0).slice(0, 16);
    for (let k = 0; k < parts.length; k++) {
      const b = parts[k].box;
      const crop = cropFor({ x: b.x * base.w, y: b.y * base.h, w: b.w * base.w, h: b.h * base.h }, base.w, base.h, 0.6, 512, 128);
      const img = cutImg(work, crop.rect, crop.outW, crop.outH);
      const hole = cutMask(mask, crop.rect, crop.outW, crop.outH);
      for (let i = 0; i < hole.data.length; i++) hole.data[i] = hole.data[i] >= 128 ? 255 : 0;
      const label = parts.length > 1 ? `Removing it on your device (${k + 1}/${parts.length})…` : "Removing it on your device…";
      const patch = await v.inpaint(img, hole, () => this.patch(spec.i, { progress: label }));
      composite(work, patch, feather(grow(hole, 2), 4), crop.rect, 1);
    }
    // the layer: the union box at the preview's own resolution
    const pad = 8;
    const x0 = Math.max(0, box.x - pad);
    const y0 = Math.max(0, box.y - pad);
    const x1 = Math.min(base.w, box.x + box.w + pad);
    const y1 = Math.min(base.h, box.y + box.h + pad);
    const rect = { x: x0 / base.w, y: y0 / base.h, w: (x1 - x0) / base.w, h: (y1 - y0) / base.h };
    const pw = x1 - x0;
    const ph = y1 - y0;
    const edge = feather(grow(mask, 3), 6);
    return { key, rect, patch: cutImg(work, rect, pw, ph), mask: cutMask(edge, rect, pw, ph), source: "device", ms: Math.round(performance.now() - t0), model: "migan-v2" };
  }

  /** one image edit on the local GPU: the crop, the instruction, the size; null when no endpoint is connected */
  private async edit(img: Img, prompt: string, seed: number): Promise<{ raw: Img; ms: number } | null> {
    const fd = new FormData();
    fd.append("image", await toPng(img), "crop.png");
    fd.append("prompt", prompt);
    fd.append("seed", String(seed));
    // 1.5× the crop, at most 1024 px: about 10–12 s on an 8 GB GPU (768 px looked soft)
    const out = fillSize(img.w, img.h);
    fd.append("width", String(out.w));
    fd.append("height", String(out.h));
    const res = await fetch("/api/gen", { method: "POST", body: fd });
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
      if (j.code === "no-endpoint") {
        this.endpointP = Promise.resolve({ local: false, model: MODEL_LABEL });
        this.snap = { ...this.snap, endpoint: { local: false, model: MODEL_LABEL } };
        return null;
      }
      throw new Error(j.error || `The local image model failed (${res.status}).`);
    }
    return { raw: await fromBlob(await res.blob()), ms: Number(res.headers.get("X-Gen-Ms")) || 0 };
  }

  /** removal on the local GPU: FLUX.2 klein repaints each group of nearby areas on its own crop (≤ 768 px), asked to
   *  continue the background and add nothing; only the masked pixels are kept */
  private async removeOnGpu(spec: LayerSpec, base: Img, mask: Mask, box: NonNullable<ReturnType<typeof bbox>>, key: string): Promise<Done | null> {
    const t0 = performance.now();
    const work: Img = { w: base.w, h: base.h, data: new Uint8ClampedArray(base.data) };
    const s = Math.min(1, 512 / Math.max(base.w, base.h));
    const parts = blobs(resampleMask(mask, Math.max(1, Math.round(base.w * s)), Math.max(1, Math.round(base.h * s))), "area", 128, 0).slice(0, 16);
    const groups = groupBoxes(
      parts.map((p) => ({ x: p.box.x * base.w, y: p.box.y * base.h, w: p.box.w * base.w, h: p.box.h * base.h })),
      768 / 1.7,
    );
    let ms = 0;
    for (let k = 0; k < groups.length; k++) {
      const crop = cropFor(groups[k], base.w, base.h, 0.35, 768, 384);
      const img = cutImg(work, crop.rect, crop.outW, crop.outH);
      this.patch(spec.i, { progress: groups.length > 1 ? `Removing it on the local GPU (${k + 1}/${groups.length})…` : "Removing it on the local GPU…" });
      const r = await this.edit(img, removePrompt(spec.mask), spec.seed);
      if (!r) return null;
      ms += r.ms;
      const hole = cutMask(mask, crop.rect, r.raw.w, r.raw.h);
      for (let i = 0; i < hole.data.length; i++) hole.data[i] = hole.data[i] >= 128 ? 255 : 0;
      composite(work, r.raw, feather(grow(hole, 2), 4), crop.rect, 1);
    }
    const pad = 8;
    const x0 = Math.max(0, box.x - pad);
    const y0 = Math.max(0, box.y - pad);
    const x1 = Math.min(base.w, box.x + box.w + pad);
    const y1 = Math.min(base.h, box.y + box.h + pad);
    const rect = { x: x0 / base.w, y: y0 / base.h, w: (x1 - x0) / base.w, h: (y1 - y0) / base.h };
    const edge = feather(grow(mask, 3), 6);
    return { key, rect, patch: cutImg(work, rect, x1 - x0, y1 - y0), mask: cutMask(edge, rect, x1 - x0, y1 - y0), source: "local", ms: ms || Math.round(performance.now() - t0), model: MODEL_LABEL };
  }

  private async fill(spec: LayerSpec, base: Img, mask: Mask, box: NonNullable<ReturnType<typeof bbox>>, key: string): Promise<Done | null> {
    const whole = canonical(spec.mask) === "all";
    const crop = whole ? cropFor(null, base.w, base.h, 0.35, 768) : cropFor(box, base.w, base.h, 0.35, 768);
    const img = cutImg(base, crop.rect, crop.outW, crop.outH);
    this.patch(spec.i, { progress: "Painting it on the local GPU…" });
    const r = await this.edit(img, editPrompt(spec.kind, spec.mask, spec.prompt), spec.seed);
    if (!r) {
      this.patch(spec.i, { status: "needs-endpoint", progress: null });
      return null;
    }
    // the model's pixels as they are, only inside the mask: a colour pull toward the old pixels at the seam drew the
    // old sky or grass back in as a halo, and with SAM's exact edges there is no gap to hide
    const m = cutMask(mask, crop.rect, r.raw.w, r.raw.h);
    return { key, rect: crop.rect, patch: r.raw, mask: whole ? m : feather(m, Math.max(2, Math.round(r.raw.w / 200))), source: "local", ms: r.ms, model: MODEL_LABEL };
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
        // a removal that fell back to the device has the device's key
        for (const model of s.kind === "fill" ? [KEY_MODEL.fill] : [await this.keyModel(s.kind), KEY_MODEL.removeDevice]) {
          const key = await cacheKey({ photo: this.photo.hash, kind: s.kind, mask: this.maskKey(s.i, s), prompt: s.prompt, seed: s.seed, model });
          if (this.results.has(key)) {
            this.doneKeys.set(s.i, key);
            break;
          }
        }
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
    if (!st || replayOnly(this.snap.endpoint)) return;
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
      const key = await cacheKey({ photo: this.photo.hash, kind: spec.kind, mask: this.maskKey(i, spec), prompt: spec.prompt, seed, model: await this.keyModel(spec.kind) });
      let d = this.results.get(key) ?? null;
      try {
        if (!d) {
          const stored = await getLayer(key);
          if (stored) d = { ...stored, key };
        }
        if (!d && !this.picks.get(i) && !this.brushes.has(i)) {
          const rec = await this.loadRecorded(spec).catch(() => null);
          if (rec) d = { ...rec, key };
        }
        if (!d && replayOnly(await this.endpoint())) {
          const now = this.state.get(i);
          if (now) this.patch(i, { variations: now.variations.map((x) => (x.status === "waiting" ? { ...x, status: "needs-endpoint" as Status } : x)) });
          return;
        }
        if (!d) {
          const mask = await this.resolveMask(spec, base);
          if (typeof mask === "string") return;
          const box = bbox(mask, 32);
          if (!box) return;
          d = spec.kind === "fill" ? await this.fill(spec, base, mask, box, key) : null;
          if (!d) {
            // no local GPU: the versions that weren't recorded can't be made here
            const now = this.state.get(i);
            if (now) this.patch(i, { variations: now.variations.map((x) => (x.status === "waiting" ? { ...x, status: "needs-endpoint" as Status } : x)) });
            return;
          }
          void putLayer(key, { rect: d.rect, patch: d.patch, mask: d.mask, source: d.source, ms: d.ms, model: d.model });
        }
        d.spec ??= { kind: spec.kind, mask: spec.mask, prompt: spec.prompt, seed };
        this.results.set(key, d);
        const thumb = await thumbOf(base, d);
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

/** merge boxes whose union stays small (at most `max` px on its long side), or that fill at least `dense` of their
 *  union (a crowd split in two): nearby areas share one GPU edit; far-apart small ones keep their own close crop */
export function groupBoxes(boxes: { x: number; y: number; w: number; h: number }[], max: number, dense = 0.35) {
  const out = boxes.map((b) => ({ ...b }));
  for (let merged = true; merged; ) {
    merged = false;
    for (let a = 0; a < out.length && !merged; a++)
      for (let b = a + 1; b < out.length && !merged; b++) {
        const x = Math.min(out[a].x, out[b].x);
        const y = Math.min(out[a].y, out[b].y);
        const w = Math.max(out[a].x + out[a].w, out[b].x + out[b].w) - x;
        const h = Math.max(out[a].y + out[a].h, out[b].y + out[b].h) - y;
        if (Math.max(w, h) <= max || (out[a].w * out[a].h + out[b].w * out[b].h) / (w * h) >= dense) {
          out[a] = { x, y, w, h };
          out.splice(b, 1);
          merged = true;
        }
      }
  }
  return out;
}
