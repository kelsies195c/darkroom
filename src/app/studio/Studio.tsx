"use client";

// The studio: the photo (hero), the rack the model composed for the look, the prompt, the film strip of history,
// and My looks. The model is called only from ask(); every knob, undo, preset and batch runs locally.

import { Renderer } from "@openuidev/react-lang";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { normalizeOp, normalizeRecipe, type Op } from "@/engine/ops";
import { Pipeline } from "@/engine/pipeline";
import { computeStats, contextText, type ImageStats } from "@/engine/stats";
import { ACCEPT, decodeFile, decodeUrl, download, exportImage, fitBitmap } from "@/lib/image";
import { loadPresets, makePreset, presetsFromFile, presetsToFile, savePresets, type Preset } from "@/lib/presets";
import { OfflineError, generate, replayFetcher, type Recording } from "@/rack/generate";
import { type Field, HostContext, type Host } from "@/rack/host";
import { library } from "@/rack/library";
import { bakeState, evaluateProgram, fallbackRack, patchedStates, stateTargets, type Target } from "@/rack/program";
import { SAMPLES, sampleById, type Sample } from "@/data/samples";
import REPLAYS from "@/data/replays.json";
import { Batch } from "./Batch";
import { ProgramView } from "./ProgramView";
import { Icon } from "./Icon";
import { Roll, type Mood } from "./Roll";
import { decodeLook, encodeLook, LINK_PREFIX } from "@/lib/share";
import type { Img } from "@/engine/cpu";
import { GenManager, type LayerSpec, replayOnly } from "@/gen/manager";
import { photoHash } from "@/gen/cache";
import type { Mask } from "@/gen/mask";
import { Brush } from "./Brush";

/** the pixels of a bitmap, for the generative layers (composited on the CPU, once per edit) */
function pixelsOf(b: ImageBitmap): Img {
  const c = new OffscreenCanvas(b.width, b.height);
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(b, 0, 0);
  const d = g.getImageData(0, 0, b.width, b.height);
  return { w: d.width, h: d.height, data: d.data };
}

/** the gen ops of a raw recipe, with their index in it (the rack finds its layer by that index) */
function genSpecs(raw: unknown): LayerSpec[] {
  if (!Array.isArray(raw)) return [];
  const out: LayerSpec[] = [];
  raw.forEach((r, i) => {
    if (out.length >= 3 || !r || typeof r !== "object" || (r as { op?: unknown }).op !== "gen") return;
    const o = normalizeOp(r, i);
    if (!o || !o.on) return;
    const p = o.params as Record<string, unknown>;
    out.push({ i, kind: p.kind === "fill" ? "fill" : "remove", mask: String(p.mask ?? ""), prompt: String(p.prompt ?? ""), seed: Number(p.seed) || 1, strength: Number(p.strength ?? 1) });
  });
  return out;
}

type Replay = { id: string; sample: string; prompt: string; chunks: [number, string][]; follow?: Recording[] };
const replays = (REPLAYS as unknown as Replay[]).map((r) => {
  const text = r.chunks.map((c) => c[1]).join("");
  return { ...r, title: /Rack\("([^"]+)"/.exec(text)?.[1] ?? "", gen: text.includes('op: "gen"') };
});
/** what the demo film shows, in its order, listed first so a viewer finds the same things (and each look once) */
const FILM = ["indoor-fix", "street-90s", "street-tourists", "street-sky"];
const filmReplays = FILM.map((id) => replays.find((r) => r.id === id)).filter((r) => !!r);
const FILM_FOLLOW = "add a vignette I can control";

type Photo = { id: string; name: string; full: ImageBitmap; preview: ImageBitmap; sample?: string };
type Source = "live" | "replay" | "preset" | "fallback";
type Look = { key: number; program: string; source: Source; ms?: number; retried?: boolean; replayId?: string; note?: string };
type Snap = { program: string | null; state: Record<string, unknown>; key: number };
type Entry = { id: number; label: string; kind: "start" | "ask" | "follow" | "control" | "look" | "undo"; snap: Snap; thumb?: string };
type Toast = { text: string; tone?: "ok" | "warn" } | null;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
const PREVIEW_EDGE = 2048;
const STATS_EDGE = 220;

// a tiny external store for the live $state (the program view and the counters read it without re-rendering the studio)
function createStateStore() {
  let state: Record<string, unknown> = {};
  const subs = new Set<() => void>();
  return {
    get: () => state,
    set(next: Record<string, unknown>) {
      state = next;
      subs.forEach((f) => f());
    },
    subscribe(f: () => void) {
      subs.add(f);
      return () => subs.delete(f);
    },
  };
}

// The blur's focus point, on the photo: drag it (or use the arrow keys) and the knobs' blur follows.
function FocusPuck({ nx, ny, subscribe, fields, canvas, onDone }: { nx: string; ny: string; subscribe: (f: () => void) => () => void; fields: Map<string, Field>; canvas: () => HTMLCanvasElement | null; onDone: () => void }) {
  // read through the rack's bridge: the knob store only learns a value once it changes
  const pos = useSyncExternalStore(subscribe, () => `${fields.get(nx)?.get()},${fields.get(ny)?.get()}`, () => "");
  const drag = useRef(false);
  const [x, y] = pos.split(",").map(Number);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const put = (px: number, py: number) => {
    fields.get(nx)?.set(Math.round(Math.min(1, Math.max(0, px)) * 100) / 100);
    fields.get(ny)?.set(Math.round(Math.min(1, Math.max(0, py)) * 100) / 100);
  };
  const at = (e: React.PointerEvent) => {
    const r = canvas()?.getBoundingClientRect();
    if (r) put((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  };
  return (
    <button
      type="button"
      className="focus-puck"
      style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
      aria-label={`Focus point at ${Math.round(x * 100)}%, ${Math.round(y * 100)}%. Drag it, or use the arrow keys, to move what stays sharp.`}
      onPointerDown={(e) => {
        e.stopPropagation();
        drag.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => drag.current && at(e)}
      onPointerUp={() => {
        if (!drag.current) return;
        drag.current = false;
        onDone();
      }}
      onKeyDown={(e) => {
        const d = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02] }[e.key];
        if (!d) return;
        e.preventDefault();
        put(x + d[0], y + d[1]);
      }}
      onKeyUp={(e) => e.key.startsWith("Arrow") && onDone()}
    >
      <span className="focus-ring" aria-hidden />
      <span className="focus-l">Focus</span>
    </button>
  );
}

export default function Studio() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const pipeRef = useRef<Pipeline | null>(null);
  const opsRef = useRef<Op[]>([]);
  const titleRef = useRef("");
  const wipeRef = useRef(0);
  const holdRef = useRef(false);
  const wipeSetter = useRef<((v: number) => void) | null>(null);
  const statsRef = useRef<ImageStats | null>(null);
  const editedRef = useRef<{ img: Img; stats: ImageStats } | null>(null);
  const origImgRef = useRef<Img | null>(null);
  const fieldsRef = useRef(new Map<string, Field>());
  const claimsRef = useRef(new Map<string, string>());
  const statsSubs = useRef(new Set<() => void>());
  const contextRef = useRef<{ text: string; stats: ImageStats } | null>(null);
  const frameTimes = useRef<number[]>([]);
  const stateStore = useMemo(createStateStore, []);
  const abortRef = useRef<AbortController | null>(null);
  const keyRef = useRef(1);
  const photoRef = useRef<Photo | null>(null);
  const basePxRef = useRef<Img | null>(null);
  const [brushing, setBrushing] = useState<{ i: number; mask: Mask } | null>(null);

  const [photo, setPhoto] = useState<Photo | null>(null);
  const [look, setLook] = useState<Look | null>(null);
  const [stream, setStream] = useState<string | null>(null);
  const [restore, setRestore] = useState<Record<string, unknown> | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [spot, setSpot] = useState<Set<string>>(new Set());
  const [entering, setEntering] = useState(false);
  const [history, setHistory] = useState<Entry[]>([]);
  const [cursor, setCursor] = useState(0);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [calls, setCalls] = useState(0);
  const [live, setLive] = useState<boolean | null>(null);
  const [toast, setToast] = useState<Toast>(null);
  const [tab, setTab] = useState<"rack" | "program">("rack");
  const [developing, setDeveloping] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportFmt, setExportFmt] = useState<"image/jpeg" | "image/png">("image/jpeg");
  const [exportStrip, setExportStrip] = useState(false);
  const [photosOpen, setPhotosOpen] = useState(false);
  const [looksOpen, setLooksOpen] = useState(false); // the My looks drawer below 1180 px
  const [batchFor, setBatchFor] = useState<Preset | null>(null);
  const [sheet, setSheet] = useState<"peek" | "half" | "full">("half");
  const [wipe, setWipeUi] = useState(0);
  const [prompt, setPrompt] = useState("");
  const [hint, setHint] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [drop, setDrop] = useState(false);
  const reducedMotion = useSyncExternalStore(
    (f) => {
      const m = window.matchMedia("(prefers-reduced-motion: reduce)");
      m.addEventListener("change", f);
      return () => m.removeEventListener("change", f);
    },
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );

  const flash = useCallback((text: string, tone: "ok" | "warn" = "ok") => {
    setToast({ text, tone });
    window.clearTimeout((flash as unknown as { t?: number }).t);
    (flash as unknown as { t?: number }).t = window.setTimeout(() => setToast(null), 3600);
  }, []);

  // ------------------------------------------------------------------------------------------------------------
  // Rendering

  const raf = useRef(0);
  const statsTimer = useRef(0);
  const fit = useRef({ w: 0, h: 0 });

  // a value changed (the knob store) or a frame was drawn (the edited stats): either can move the focus point
  const subscribeAll = useCallback(
    (f: () => void) => {
      const a = stateStore.subscribe(f);
      statsSubs.current.add(f);
      return () => {
        a();
        statsSubs.current.delete(f);
      };
    },
    [stateStore],
  );

  // the photo's generative layers: they change the source the look renders on
  const genRef = useRef<GenManager | null>(null);
  genRef.current ??= new GenManager({
    base: () => {
      const ph = photoRef.current;
      if (!ph) return null;
      return (basePxRef.current ??= pixelsOf(ph.preview));
    },
    apply: (img) => {
      const p = pipeRef.current;
      const ph = photoRef.current;
      if (!p || !ph) return;
      p.setEdited(img);
      requestDrawRef.current();
    },
    flash: (m, tone) => flashRef.current(m, tone === "warn" ? "warn" : undefined),
  });
  const gen = genRef.current;
  // the hosted demo (no live text model, no GPU) only replays recordings: no prompt, no model in the browser
  const replayMode = replayOnly(useSyncExternalStore(gen.subscribe, () => gen.snapshot().endpoint, () => null));
  // tests and recordings read the layers from here
  if (typeof window !== "undefined") (window as unknown as { __darkroomGen?: GenManager }).__darkroomGen = gen;
  const flashRef = useRef(flash);
  flashRef.current = flash;

  const subscribeEdited = useCallback((f: () => void) => {
    statsSubs.current.add(f);
    return () => {
      statsSubs.current.delete(f);
    };
  }, []);

  const updateStats = useCallback(() => {
    const p = pipeRef.current;
    const src = p?.sourceSize;
    if (!p || !src) return;
    const out = p.outputSize(opsRef.current);
    const s = Math.min(1, STATS_EDGE / Math.max(out.w, out.h));
    p.render(opsRef.current, { offscreen: true, width: Math.max(1, Math.round(out.w * s)), height: Math.max(1, Math.round(out.h * s)) });
    const img = p.readPixels();
    statsRef.current = computeStats(img, out.w, out.h);
    editedRef.current = { img, stats: statsRef.current };
    statsSubs.current.forEach((f) => f());
  }, []);

  const draw = useCallback(() => {
    raf.current = 0;
    const p = pipeRef.current;
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!p || !stage || !canvas || !p.sourceSize) return;
    const t0 = performance.now();
    const out = p.outputSize(opsRef.current);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cs = getComputedStyle(stage); // fit inside the content box, not over the padding
    const bw = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const bh = stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const scale = Math.min(bw / out.w, bh / out.h);
    const cssW = Math.max(1, Math.floor(out.w * scale));
    const cssH = Math.max(1, Math.floor(out.h * scale));
    if (fit.current.w !== cssW || fit.current.h !== cssH) {
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      fit.current = { w: cssW, h: cssH };
    }
    const pw = Math.min(out.w, Math.round(cssW * dpr));
    const ph = Math.min(out.h, Math.round(cssH * dpr));
    p.render(opsRef.current, { width: pw, height: ph, split: holdRef.current ? 1 : wipeRef.current });
    const dt = performance.now() - t0;
    frameTimes.current.push(dt);
    if (frameTimes.current.length > 600) frameTimes.current.shift();
    window.clearTimeout(statsTimer.current);
    statsTimer.current = window.setTimeout(updateStats, 120);
  }, [updateStats]);

  const requestDraw = useCallback(() => {
    if (!raf.current) raf.current = requestAnimationFrame(draw);
  }, [draw]);
  const requestDrawRef = useRef(requestDraw);
  requestDrawRef.current = requestDraw;

  useEffect(() => {
    try {
      pipeRef.current = new Pipeline(canvasRef.current!);
    } catch (e) {
      setError(e instanceof Error ? e.message : "WebGL2 is not available.");
    }
    const ro = new ResizeObserver(() => requestDraw());
    if (stageRef.current) ro.observe(stageRef.current);
    const lost = (e: Event) => {
      e.preventDefault();
      setError("The graphics context was lost. Reload the page to keep editing.");
    };
    canvasRef.current?.addEventListener("webglcontextlost", lost);
    (window as unknown as Record<string, unknown>).__darkroom = { frameTimes: frameTimes.current, ops: () => opsRef.current, state: () => stateStore.get() };
    fetch("/api/look")
      .then((r) => r.json())
      .then((d) => setLive(!!d.live))
      .catch(() => setLive(false));
    void genRef.current?.refreshEndpoint();
    setPresets(loadPresets());
    return () => {
      ro.disconnect();
      pipeRef.current?.dispose(false);
      pipeRef.current = null;
    };
  }, [requestDraw, stateStore]);

  // ------------------------------------------------------------------------------------------------------------
  // Photos

  const openPhoto = useCallback(
    async (blob: Blob | string, name: string, sample?: string) => {
      try {
        const full = typeof blob === "string" ? await decodeUrl(blob) : await decodeFile(blob);
        const preview = await fitBitmap(full, PREVIEW_EDGE);
        const p = pipeRef.current;
        if (!p) return null;
        setPhoto((old) => {
          if (old) {
            old.full.close();
            old.preview.close();
          }
          return (photoRef.current = { id: `${name}-${Date.now()}`, name, full, preview, sample });
        });
        p.setSource(preview);
        basePxRef.current = null;
        setBrushing(null);
        void photoHash(pixelsOf(await fitBitmap(full, 256))).then((h) => gen.setPhoto(h, sample));
        // the context the model gets: stats of the untouched photo
        const s = Math.min(1, STATS_EDGE / Math.max(preview.width, preview.height));
        p.render([], { offscreen: true, width: Math.max(1, Math.round(preview.width * s)), height: Math.max(1, Math.round(preview.height * s)) });
        const px = p.readPixels();
        const stats = computeStats(px, full.width, full.height);
        contextRef.current = { text: contextText(stats), stats };
        editedRef.current = null;
        origImgRef.current = px;
        fit.current = { w: 0, h: 0 };
        requestDraw();
        return full;
      } catch (e) {
        flash(e instanceof Error ? e.message : "Couldn't open that photo.", "warn");
        return null;
      }
    },
    [flash, requestDraw],
  );

  const openSample = useCallback((s: Sample) => openPhoto(s.src, s.name, s.id), [openPhoto]);

  useEffect(() => {
    // ?replay=<id> opens straight into a recorded look (used by the e2e run and the demo film)
    if (!new URLSearchParams(location.search).get("replay")) void openSample(SAMPLES[0]);
  }, [openSample]);

  // drop + paste anywhere
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith("image/"));
      if (f) void openPhoto(f, f.name || "Pasted photo");
    };
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) {
        e.preventDefault();
        setDrop(true);
      }
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDrop(false);
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      setDrop(false);
      const f = e.dataTransfer?.files?.[0];
      if (f) void openPhoto(f, f.name);
    };
    window.addEventListener("paste", onPaste);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", onDrop);
    };
  }, [openPhoto]);

  // ------------------------------------------------------------------------------------------------------------
  // History

  const thumb = useCallback(() => {
    const c = canvasRef.current;
    if (!c || !c.width) return undefined;
    const t = document.createElement("canvas");
    const s = 150 / Math.max(c.width, c.height);
    t.width = Math.round(c.width * s);
    t.height = Math.round(c.height * s);
    t.getContext("2d")!.drawImage(c, 0, 0, t.width, t.height);
    return t.toDataURL("image/jpeg", 0.72);
  }, []);

  const lookRef = useRef<Look | null>(null);
  lookRef.current = look;
  const cursorRef = useRef(0);
  cursorRef.current = cursor;

  const push = useCallback(
    (label: string, kind: Entry["kind"], snap?: Snap) => {
      // wait one frame so the photo shows the change before we take the thumbnail
      requestAnimationFrame(() => {
        const l = lookRef.current;
        const s: Snap = snap ?? { program: l?.program ?? null, state: { ...stateStore.get() }, key: l?.key ?? 0 };
        setHistory((h) => {
          const kept = h.slice(0, cursorRef.current + 1);
          const next = [...kept, { id: Date.now() + Math.random(), label, kind, snap: s, thumb: thumb() }].slice(-60);
          setCursor(next.length - 1);
          return next;
        });
      });
    },
    [stateStore, thumb],
  );

  // a new photo starts a new drying line: its own Original, then the look that is on it (if any)
  useEffect(() => {
    if (!photo) return;
    const b = photo.preview;
    const t = document.createElement("canvas");
    const sc = 150 / Math.max(b.width, b.height);
    t.width = Math.round(b.width * sc);
    t.height = Math.round(b.height * sc);
    t.getContext("2d")!.drawImage(b, 0, 0, t.width, t.height);
    setHistory([{ id: Date.now() + Math.random(), label: "Original", kind: "start", snap: { program: null, state: {}, key: 0 }, thumb: t.toDataURL("image/jpeg", 0.72) }]);
    setCursor(0);
    cursorRef.current = 0;
    if (lookRef.current) push(titleRef.current || "Look", "look");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo?.id]);

  const goTo = useCallback(
    (i: number) => {
      const e = history[i];
      if (!e) return;
      setCursor(i);
      setSpot(new Set());
      setEntering(false);
      if (!e.snap.program) {
        setLook(null);
        opsRef.current = [];
        gen.sync([]);
        requestDraw();
        return;
      }
      const cur = lookRef.current;
      if (cur && cur.program === e.snap.program && cur.key === e.snap.key) setRestore({ ...e.snap.state });
      else {
        setLook({ key: e.snap.key || ++keyRef.current, program: e.snap.program, source: cur?.source ?? "preset" });
        setRestore({ ...e.snap.state });
      }
    },
    [history, requestDraw],
  );

  const undo = useCallback(() => cursor > 0 && goTo(cursor - 1), [cursor, goTo]);
  const redo = useCallback(() => cursor < history.length - 1 && goTo(cursor + 1), [cursor, history.length, goTo]);

  // ------------------------------------------------------------------------------------------------------------
  // Asking (the only place the model is called) and replays

  const run = useCallback(
    async (text: string, opts: { replay?: Recording; replayId?: string } = {}) => {
      const q = text.trim();
      if (!q || !photo) return;
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setError(null);
      setPrompt("");
      const cur = lookRef.current;
      const follow = !!cur?.program && !stream;
      const startState = { ...stateStore.get() };
      const base = follow ? bakeState(cur!.program, startState) : null;
      const key = follow ? cur!.key : ++keyRef.current;
      setBusy(opts.replay ? "Replaying a recorded look" : follow ? "Adjusting the rack" : "Developing the look");
      setTab("rack");
      setSheet((s) => (s === "peek" ? "half" : s));
      setSpot(new Set());
      if (!follow) {
        setEntering(true);
        setRestore(undefined);
        setLook({ key, program: "", source: opts.replay ? "replay" : "live", replayId: opts.replayId });
        setStream("");
      }
      try {
        const res = await generate({
          prompt: q,
          base,
          context: [contextRef.current?.text, gen.snapshot().context && `Segments found on the device: ${gen.snapshot().context}`].filter(Boolean).join("\n"),
          signal: ctrl.signal,
          fetcher: opts.replay ? replayFetcher(opts.replay) : undefined,
          hint: contextRef.current?.stats.suggest,
          onPartial: (program, patch) => {
            if (!follow) {
              setStream(program);
              return;
            }
            const names = patchedStates(patch);
            if (!names.length && program === lookRef.current?.program) return;
            const d = evaluateProgram(program).defaults;
            setLook((l) => (l ? { ...l, program } : l));
            setRestore({ ...startState, ...Object.fromEntries(names.map((n) => [n, d[n]])) });
            setSpot(new Set(names));
          },
          onRetry: () => setBusy(opts.replay ? "Replaying" : "Repairing the rack (one retry)"),
        });
        setCalls((c) => c + res.calls);
        const src: Source = res.fallback ? "fallback" : opts.replay ? "replay" : "live";
        if (follow) {
          const names = patchedStates(res.patch);
          const d = evaluateProgram(res.program).defaults;
          setLook((l) => (l ? { ...l, program: res.program, ms: res.ms, retried: res.retried, source: src === "fallback" ? l.source : src } : l));
          const after = { ...startState, ...Object.fromEntries(names.map((n) => [n, d[n]])) };
          setRestore(after);
          setSpot(new Set(names));
          // explicit snapshot: the store only catches up with `after` on the next render
          push(`“${q}”`, "follow", { program: res.program, state: after, key });
          window.setTimeout(() => setSpot(new Set()), 2600);
        } else {
          setLook({ key, program: res.program, source: src, ms: res.ms, retried: res.retried, replayId: opts.replayId });
          setStream(null);
          // the snapshot is given here: lookRef only catches up on the next render (redo used to find it empty)
          push(`“${q}”`, "ask", { program: res.program, state: { ...evaluateProgram(res.program).defaults }, key });
          window.setTimeout(() => setEntering(false), 2400);
        }
        if (res.fallback) flash("The model's rack couldn't be used, so here is a safe basic rack.", "warn");
        const rp = replays.find((r) => r.id === opts.replayId);
        setHint(follow ? [] : (rp?.follow ?? []).map((f) => f.prompt));
      } catch (e) {
        if (ctrl.signal.aborted) return;
        setStream(null);
        if (e instanceof OfflineError) {
          const rp = replays.find((r) => norm(r.prompt) === norm(q));
          if (rp && !follow) {
            setBusy(null);
            return void run(rp.prompt, { replay: rp, replayId: rp.id });
          }
          if (!follow) {
            const fb = fallbackRack(contextRef.current?.stats.suggest);
            setLook({ key, program: fb, source: "fallback" });
            push("Basic correction", "ask", { program: fb, state: { ...evaluateProgram(fb).defaults }, key });
          }
          flash("No live model on this deployment. Try one of the recorded looks.", "warn");
          setLive(false);
        } else {
          if (!follow) setLook(null);
          setError(e instanceof Error ? e.message : "Something went wrong.");
        }
      } finally {
        if (abortRef.current === ctrl) setBusy(null);
      }
    },
    [photo, stream, stateStore, push, flash],
  );

  const playReplay = useCallback(
    async (r: Replay) => {
      setPhotosOpen(false);
      if (photo?.sample !== r.sample) {
        const full = await openSample(sampleById(r.sample));
        if (!full) return;
      }
      setLook(null);
      lookRef.current = null;
      void run(r.prompt, { replay: { prompt: r.prompt, chunks: r.chunks }, replayId: r.id });
    },
    [photo?.sample, openSample, run],
  );

  // ?replay=<id>: open its photo first, play once the photo is in (run() needs the photo's context)
  const replayParam = useRef<Replay | null | undefined>(undefined);
  useEffect(() => {
    if (replayParam.current === undefined) {
      replayParam.current = replays.find((x) => x.id === new URLSearchParams(location.search).get("replay")) ?? null;
      if (replayParam.current) void openSample(sampleById(replayParam.current.sample));
    }
    const r = replayParam.current;
    if (r && photo?.sample === r.sample) {
      replayParam.current = null;
      void playReplay(r);
    }
  }, [photo?.sample, playReplay, openSample]);

  const submit = (text: string) => {
    const rp = lookRef.current?.replayId ? replays.find((r) => r.id === lookRef.current!.replayId) : null;
    const f = rp?.follow?.find((x) => norm(x.prompt) === norm(text));
    // the recorded follow-up of a recorded look, typed as is: play the recording (0 calls), as the chips used to
    if (f) return void run(text, { replay: f, replayId: rp!.id });
    const r = !lookRef.current?.program ? replays.find((x) => norm(x.prompt) === norm(text) && x.sample === photo?.sample) : null;
    if (r && live !== true) return void run(r.prompt, { replay: r, replayId: r.id });
    void run(text);
  };

  // ------------------------------------------------------------------------------------------------------------
  // Looks (presets): no model calls

  const applyPreset = useCallback(
    (p: Preset) => {
      setEntering(true);
      setSpot(new Set());
      setLooksOpen(false);
      const key = ++keyRef.current;
      setLook({ key, program: p.program, source: "preset" });
      setRestore({ ...p.state });
      setHint([]);
      push(`Look: ${p.name}`, "look", { program: p.program, state: { ...p.state }, key });
      window.setTimeout(() => setEntering(false), 2000);
    },
    [push],
  );

  // #look=<token>: a shared look, applied to whatever photo is open once it is in (0 model calls)
  const sharedRef = useRef<Promise<Preset | null> | "none" | null>(null);
  useEffect(() => {
    if (sharedRef.current === null) {
      sharedRef.current = location.hash.startsWith(LINK_PREFIX) ? decodeLook(location.hash.slice(LINK_PREFIX.length)) : "none";
      if (sharedRef.current !== "none") window.history.replaceState(null, "", location.pathname + location.search);
    }
    if (!photo || sharedRef.current === "none") return;
    const pending = sharedRef.current;
    sharedRef.current = "none";
    void pending.then((p) => {
      if (!p) return flash("That link doesn't hold a look Darkroom can use.", "warn");
      applyPreset(p);
      flash(`Opened the shared look “${p.name}”. A link carries the look, never a photo: this is yours.`);
    });
  }, [photo, applyPreset, flash]);

  const copyLink = useCallback(async () => {
    const l = lookRef.current;
    if (!l?.program) return;
    const url = `${location.origin}${location.pathname}${LINK_PREFIX}${await encodeLook(titleRef.current || "Shared look", l.program, stateStore.get())}`;
    try {
      await navigator.clipboard.writeText(url);
      flash("Link copied. It carries the look and the knob positions, never the photo.");
    } catch {
      window.prompt("Copy this link. It carries the look, never the photo.", url);
    }
  }, [flash, stateStore]);

  const saveLook = useCallback(
    (name?: string) => {
      const l = lookRef.current;
      if (!l?.program) return null;
      const p = makePreset(name || titleRef.current || "My look", l.program, stateStore.get(), thumb());
      setPresets((list) => {
        const next = [p, ...list.filter((x) => x.name !== p.name)].slice(0, 40);
        savePresets(next);
        return next;
      });
      flash(`Saved “${p.name}” to My looks`);
      return p;
    },
    [flash, stateStore, thumb],
  );

  const removePreset = (id: string) =>
    setPresets((list) => {
      const next = list.filter((x) => x.id !== id);
      savePresets(next);
      return next;
    });

  // ------------------------------------------------------------------------------------------------------------
  // Export

  const doExport = useCallback(
    async (fmt = exportFmt, strip = exportStrip) => {
      if (!photo || developing) return null;
      setExportOpen(false);
      setDeveloping(true);
      try {
        const ops = opsRef.current;
        const title = titleRef.current || "Original";
        const detail = ops
          .filter((o) => o.on)
          .slice(0, 6)
          .map((o) => o.op)
          .join(" / ");
        const [res] = await Promise.all([
          (async () => {
            // content edits composite onto the full-resolution photo, then the look renders on that
            if (!gen.hasLayers) return exportImage(photo.full, ops, { format: fmt, quality: 0.92, strip: strip ? { title, detail } : null });
            const px = gen.compositeOnto(pixelsOf(photo.full));
            const bmp = await createImageBitmap(new ImageData(px.data as Uint8ClampedArray<ArrayBuffer>, px.w, px.h));
            try {
              return await exportImage(bmp, ops, { format: fmt, quality: 0.92, strip: strip ? { title, detail } : null });
            } finally {
              bmp.close();
            }
          })(),
          new Promise((r) => setTimeout(r, reducedMotion ? 0 : 1400)),
        ]);
        const base = (photo.name.replace(/\.[a-z0-9]+$/i, "") || "photo").replace(/[^\w-]+/g, "-").toLowerCase();
        const file = `${base}-${title.replace(/[^\w]+/g, "-").toLowerCase()}.${fmt === "image/png" ? "png" : "jpg"}`;
        download(res.blob, file);
        flash(`Exported ${res.width}×${res.height} ${fmt === "image/png" ? "PNG" : "JPEG"} in ${(res.ms / 1000).toFixed(1)} s${res.scaled ? " (scaled to the GPU limit)" : ""}`);
        return file;
      } catch (e) {
        flash(e instanceof Error ? e.message : "Export failed.", "warn");
        return null;
      } finally {
        setDeveloping(false);
      }
    },
    [photo, developing, exportFmt, exportStrip, flash, reducedMotion],
  );

  // ------------------------------------------------------------------------------------------------------------
  // The host the rack components talk to

  const defaults = useMemo(() => (look?.program ? evaluateProgram(look.program).defaults : {}), [look?.program]);
  const idx = useRef(0);
  useEffect(() => {
    idx.current = 0;
    claimsRef.current.clear();
  }, [look?.key]);
  // what each $state moves; not recomputed for every streamed chunk of a follow-up
  const targetsRef = useRef<Record<string, Target[]>>({});
  const targets = useMemo(() => {
    if (!busy) targetsRef.current = look?.program ? stateTargets(look.program) : {};
    return targetsRef.current;
  }, [look?.program, busy]);

  const host: Host = useMemo(
    () => ({
      setRecipe(raw, title) {
        const next = normalizeRecipe(raw);
        titleRef.current = title;
        if (JSON.stringify(next) === JSON.stringify(opsRef.current)) return;
        opsRef.current = next;
        gen.sync(genSpecs(raw));
        requestDraw();
      },
      stats: () => statsRef.current,
      subscribeStats(f) {
        statsSubs.current.add(f);
        return () => statsSubs.current.delete(f);
      },
      setWipe(v) {
        wipeRef.current = v;
        setWipeUi(v);
        requestDraw();
      },
      registerWipe(s) {
        wipeSetter.current = s;
      },
      commit(label) {
        push(label, "control");
      },
      spotlight: spot,
      entering,
      defaults,
      nextIndex: () => idx.current++,
      reducedMotion,
      targets,
      fields: fieldsRef.current,
      edited: () => editedRef.current?.img ?? null,
      original: () => origImgRef.current,
      loupe(cx, cy, w, h) {
        const p = pipeRef.current;
        if (!p?.sourceSize) return null;
        const out = p.outputSize(opsRef.current);
        const tw = Math.max(1, Math.min(w, out.w));
        const th = Math.max(1, Math.min(h, out.h));
        const x = Math.round(Math.min(out.w - tw, Math.max(0, cx * out.w - tw / 2)));
        const y = Math.round(Math.min(out.h - th, Math.max(0, cy * out.h - th / 2)));
        p.render(opsRef.current, { offscreen: true, tile: { x, y, w: tw, h: th }, width: out.w, height: out.h });
        return p.readPixels();
      },
      claimScope(kind, id) {
        const owner = claimsRef.current.get(kind);
        if (owner === undefined) claimsRef.current.set(kind, id);
        return (owner ?? id) === id;
      },
      gen,
      brush(i) {
        void gen.currentMask(i).then((mask) => mask && setBrushing({ i, mask }));
      },
    }),
    [requestDraw, push, spot, entering, defaults, reducedMotion, targets, stateStore],
  );

  const tools = useMemo(
    () => ({
      "image.stats": async () => {
        const s = statsRef.current;
        if (!s) return { summary: "", mean: 0, contrast: 0, cast: "", clipped: "" };
        const clipped = `${(s.clipLow * 100).toFixed(1)}% / ${(s.clipHigh * 100).toFixed(1)}%`;
        return { summary: `Mean ${s.meanL.toFixed(2)} · contrast ${s.contrast.toFixed(2)} · ${s.cast} · clipped ${clipped}`, mean: s.meanL, contrast: s.contrast, cast: s.cast, clipped };
      },
      "presets.list": async () => ({ presets: presets.map((p) => ({ id: p.id, name: p.name })), count: presets.length }),
      "preset.save": async (a: Record<string, unknown>) => {
        const p = saveLook(typeof a.name === "string" ? a.name : undefined);
        return { ok: !!p, name: p?.name ?? "" };
      },
      export: async (a: Record<string, unknown>) => {
        const file = await doExport(a.format === "png" ? "image/png" : "image/jpeg", a.strip === true);
        return { ok: !!file, file: file ?? "" };
      },
      "recipe.reset": async () => {
        setRestore({ ...defaults });
        push("Reset to starting values", "control");
        return { ok: true };
      },
    }),
    [presets, saveLook, doExport, defaults, push],
  );

  // ------------------------------------------------------------------------------------------------------------
  // Keyboard: \ hold = before, Z undo (Shift+Z redo), E export, / prompt

  useEffect(() => {
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) && (t as HTMLInputElement).type !== "range";
    const down = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey ? e.key.toLowerCase() === "z" : false) {
        e.preventDefault();
        return e.shiftKey ? redo() : undo();
      }
      if (typing(e.target) || e.altKey || e.metaKey || e.ctrlKey) return;
      if (e.key === "\\") {
        if (!holdRef.current) {
          holdRef.current = true;
          requestDraw();
        }
        e.preventDefault();
      } else if (e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (e.key.toLowerCase() === "y") redo();
      else if (e.key.toLowerCase() === "e") {
        e.preventDefault();
        void doExport();
      } else if (e.key === "/") {
        e.preventDefault();
        promptRef.current?.focus();
      } else if (e.key === "Escape") {
        setExportOpen(false);
        setPhotosOpen(false);
        setLooksOpen(false);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === "\\") {
        holdRef.current = false;
        requestDraw();
      }
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [undo, redo, doExport, requestDraw]);

  // wipe dragged on the photo
  const wipeDrag = useRef(false);
  const onStagePointer = (e: React.PointerEvent, phase: "down" | "move" | "up") => {
    const c = canvasRef.current;
    if (!c || !look?.program) return;
    if (phase === "down") {
      if (!(e.target as HTMLElement).closest(".wipe-handle, .canvas-wrap")) return;
      wipeDrag.current = true;
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    }
    if (!wipeDrag.current) return;
    if (phase === "up") {
      wipeDrag.current = false; // comparing is not an edit: no history entry
      return;
    }
    const r = c.getBoundingClientRect();
    const v = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    if (wipeSetter.current) wipeSetter.current(v);
    else {
      wipeRef.current = v;
      setWipeUi(v);
      requestDraw();
    }
  };

  // ------------------------------------------------------------------------------------------------------------

  const program = stream ?? look?.program ?? null;
  const streaming = stream !== null;
  // pins are placed in source coordinates: a crop moves the frame, so they step aside
  const cropped = opsRef.current.some((o) => o.op === "crop" && o.on);
  // the $states behind the blur's centre (the model's own, or $focusX / $focusY bound by bindFocus)
  const bound = (key: string) => Object.entries(targets).find(([, ts]) => ts.some((t) => t.op === "blur" && t.key === key))?.[0];
  const focus = bound("x") && bound("y") ? ([bound("x")!, bound("y")!] as const) : null;
  // Roll cheers for a moment when a look lands
  const [cheer, setCheer] = useState(false);
  useEffect(() => {
    if (!look || streaming) return;
    setCheer(true);
    const t = setTimeout(() => setCheer(false), 2600);
    return () => clearTimeout(t);
  }, [look?.key, streaming]); // eslint-disable-line react-hooks/exhaustive-deps
  const mood: Mood = error ? "oops" : busy || streaming ? "busy" : cheer ? "happy" : "idle";
  // the darkroom's one signature moment: while the model works the print sits under the safelight; when the look
  // lands a fresh sheet comes up out of the paper and the lights go on
  const working = !!busy || streaming;
  const [printN, setPrintN] = useState(0);
  const wasWorking = useRef(false);
  useEffect(() => {
    if (wasWorking.current && !working && look && !error && !reducedMotion) setPrintN((n) => n + 1);
    wasWorking.current = working;
  }, [working]); // eslint-disable-line react-hooks/exhaustive-deps
  const sourceLabel = !look
    ? ""
    : streaming || busy
      ? busy ?? ""
      : look.source === "live"
        ? `Live model · ${((look.ms ?? 0) / 1000).toFixed(1)} s${look.retried ? " · repaired" : ""}`
        : look.source === "replay"
          ? "Replay of a recorded model reply"
          : look.source === "preset"
            ? "Saved look · no model call"
            : "Basic rack · model unavailable";
  const followChips = hint.length ? hint : [];

  return (
    <div className="studio" data-sheet={sheet} data-drop={drop || undefined} data-rail={presets.length ? "on" : undefined}>
      <header className="topbar">
        <div className="brand">
          <Roll mood={mood} size={34} />
          <span className="wordmark">Darkroom</span>
        </div>
        <button type="button" className="tb-btn" onClick={() => setPhotosOpen((o) => !o)} aria-expanded={photosOpen}>
          <Icon name="image" /> <span className="hide-sm">Photos</span>
        </button>
        <button type="button" className="tb-btn looks-btn" onClick={() => setLooksOpen((o) => !o)} aria-expanded={looksOpen} aria-label="My looks">
          <Icon name="bookmark" /> <span className="hide-sm">Looks{presets.length ? ` ${presets.length}` : ""}</span>
        </button>
        <div className="tb-right">
          <span className="calls" aria-live="polite" title="Requests sent to the language model. Knobs, undo, saved looks and batch runs make none.">
            <span className="calls-n">{calls}</span>
            <span className="calls-l">model calls</span>
          </span>
          <button type="button" className="tb-icon" onClick={undo} disabled={cursor <= 0} aria-label="Undo (Z)" title="Undo (Z)">
            <Icon name="undo" />
          </button>
          <button type="button" className="tb-icon" onClick={redo} disabled={cursor >= history.length - 1} aria-label="Redo (Shift+Z)" title="Redo (Shift+Z)">
            <Icon name="redo" />
          </button>
          <div className="export-wrap">
            <button type="button" className="tb-btn primary" onClick={() => setExportOpen((o) => !o)} aria-expanded={exportOpen} disabled={!photo || developing}>
              <Icon name="download" /> <span className="hide-sm">Export</span>
            </button>
            {exportOpen && (
              <div className="pop export-pop" role="dialog" aria-label="Export">
                <div className="seg-track" role="radiogroup" aria-label="Format">
                  {(["image/jpeg", "image/png"] as const).map((f) => (
                    <button key={f} type="button" role="radio" aria-checked={exportFmt === f} onClick={() => setExportFmt(f)}>
                      {f === "image/jpeg" ? "JPEG" : "PNG"}
                    </button>
                  ))}
                </div>
                <label className="check">
                  <input type="checkbox" checked={exportStrip} onChange={(e) => setExportStrip(e.target.checked)} /> Edge-print strip with the look&apos;s settings
                </label>
                <p className="pop-note">Full resolution{photo ? `, ${photo.full.width}×${photo.full.height}` : ""}. No EXIF or location data is written.</p>
                <button type="button" className="btn" data-variant="primary" onClick={() => void doExport()}>
                  Export full size <kbd>E</kbd>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {photosOpen && (
        <div className="pop photos-pop" role="dialog" aria-label="Photos">
          <div className="photos-grid">
            {SAMPLES.map((s) => (
              <button
                key={s.id}
                type="button"
                className="photo-pick"
                aria-current={photo?.sample === s.id || undefined}
                onClick={() => {
                  setPhotosOpen(false);
                  void openSample(s);
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.thumb} alt="" />
                <span>{s.name}</span>
              </button>
            ))}
          </div>
          <button type="button" className="btn" data-variant="primary" onClick={() => fileRef.current?.click()}>
            Open your photo…
          </button>
          <p className="pop-note">JPEG, PNG or WebP. Drop or paste works anywhere. Nothing is uploaded.</p>
        </div>
      )}
      <input
        ref={fileRef}
        type="file"
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void openPhoto(f, f.name);
          e.target.value = "";
          setPhotosOpen(false);
        }}
      />

      {looksOpen && <div className="looks-scrim" onClick={() => setLooksOpen(false)} aria-hidden />}
      <aside className="looks" aria-label="My looks" data-open={looksOpen || undefined}>
        <div className="looks-head">
          <h2>My looks</h2>
          <div className="looks-io">
            <button type="button" className="link" onClick={() => importRef.current?.click()}>
              Import
            </button>
            <button
              type="button"
              className="link"
              disabled={!presets.length}
              onClick={() => download(new Blob([presetsToFile(presets)], { type: "application/json" }), "darkroom-looks.json")}
            >
              Export
            </button>
          </div>
        </div>
        <input
          ref={importRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            try {
              const got = presetsFromFile(await f.text());
              setPresets((list) => {
                const next = [...got, ...list.filter((x) => !got.some((g) => g.id === x.id))].slice(0, 40);
                savePresets(next);
                return next;
              });
              flash(`Imported ${got.length} look${got.length > 1 ? "s" : ""}`);
            } catch (err) {
              flash(err instanceof Error ? err.message : "Couldn't read that file.", "warn");
            }
          }}
        />
        {presets.length === 0 ? (
          <p className="looks-empty">Save a look and it lands here. Apply it to any photo, or a batch of photos, without asking the model again.</p>
        ) : (
          <ul className="looks-list">
            {presets.map((p) => (
              <li key={p.id} className="look-card">
                <button type="button" className="look-apply" onClick={() => applyPreset(p)} title="Apply to this photo (no model call)">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {p.thumb ? <img src={p.thumb} alt="" /> : <span className="look-ph" />}
                  <span className="look-name">{p.name}</span>
                  <span className="look-ops">{p.recipe.map((r) => String(r.op)).join(" › ")}</span>
                </button>
                <div className="look-actions">
                  <button type="button" className="link" onClick={() => setBatchFor(p)}>
                    Batch…
                  </button>
                  <button type="button" className="link danger" onClick={() => removePreset(p.id)} aria-label={`Delete ${p.name}`}>
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <main className="stage-col">
        <div
          className="stage"
          ref={stageRef}
          onPointerDown={(e) => onStagePointer(e, "down")}
          onPointerMove={(e) => onStagePointer(e, "move")}
          onPointerUp={(e) => onStagePointer(e, "up")}
        >
          <div className="canvas-wrap" data-developing={developing || undefined} data-safelight={(working && !!photo) || undefined}>
            <canvas ref={canvasRef} className="photo" aria-label={photo ? `${photo.name}, edited` : "Photo"} role="img" />
            {printN > 0 && (
              <div key={printN} className="print-dev" aria-hidden>
                <span className="pd-red" />
                <span className="pd-paper" />
              </div>
            )}
            {look?.program && !streaming && (
              <div className="wipe" style={{ left: `${wipe * 100}%` }} data-active={wipe > 0 || undefined}>
                <span className="wipe-line" />
                <button type="button" className="wipe-handle" aria-label="Drag to compare before and after" tabIndex={-1}>
                  <Icon name="split" />
                </button>
                {wipe > 0.02 && <span className="wipe-tag before">Before</span>}
                <span className="wipe-tag after">After</span>
              </div>
            )}
            {developing && <div className="develop" aria-hidden />}
            {look?.program && !streaming && !cropped && wipe <= 0.02 && focus && (
              <FocusPuck nx={focus[0]} ny={focus[1]} subscribe={subscribeAll} fields={fieldsRef.current} canvas={() => canvasRef.current} onDone={() => push("Focus point", "control")} />
            )}
            {brushing && (
              <Brush
                mask={brushing.mask}
                onCancel={() => setBrushing(null)}
                onDone={(m) => {
                  gen.useBrush(brushing.i, m);
                  setBrushing(null);
                  push("Painted selection", "control");
                }}
              />
            )}
            {photo && (
              <p className="edge" aria-hidden>
                <span className="edge-n">{cursor + 1}A</span>
                <span className="edge-t">{history[cursor]?.label ?? "Original"}</span>
                <span className="edge-r">
                  {photo.full.width}×{photo.full.height} <Icon name="lock" /> stays on this device
                </span>
              </p>
            )}
          </div>
          {error && (
            <p className="stage-error" role="alert">
              {error}
            </p>
          )}
          {drop && <div className="drop">Drop to open. It stays on this device.</div>}
        </div>

        <div className="dock">
          {replayMode ? (
            <div className="ask ask-replay" role="note">
              <span className="ask-mode">Replay</span>
              {look?.program && followChips.length ? (
                <div className="ask-follow" aria-label="Recorded follow-ups">
                  {followChips.map((f) => (
                    <button key={f} type="button" className="mask-chip" onClick={() => submit(f)} disabled={!!busy}>
                      “{f}”
                    </button>
                  ))}
                </div>
              ) : (
                <p className="ask-note">This hosted demo replays recorded edits. Run it locally for live looks (README).</p>
              )}
            </div>
          ) : (
          <form
            className="ask"
            onSubmit={(e) => {
              e.preventDefault();
              submit(prompt);
            }}
          >
            <span className="ask-mode" aria-hidden>
              {look?.program ? "Adjust" : "Look"}
            </span>
            <input
              ref={promptRef}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={look?.program ? `${followChips[0] ?? "a little warmer"}` : "cinematic and moody, teal shadows"}
              aria-label={look?.program ? "Adjust the look" : "Ask for a look"}
              maxLength={300}
              disabled={!photo}
            />
            {busy ? (
              <button type="button" className="ask-go" onClick={() => abortRef.current?.abort()} aria-label="Stop">
                <Icon name="stop" /> <span className="hide-sm">Stop</span>
              </button>
            ) : (
              <button type="submit" className="ask-go" disabled={!prompt.trim()} aria-label="Develop">
                <span className="hide-sm">Develop</span> <Icon name="enter" />
              </button>
            )}
          </form>
          )}

          <nav className="strip" aria-label="History">
            <ol>
              {history.map((h, i) => (
                <li key={h.id}>
                  <button type="button" className="frame" aria-current={i === cursor || undefined} data-future={i > cursor || undefined} onClick={() => goTo(i)} title={h.label}>
                    <span className="frame-pic">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {h.thumb ? <img src={h.thumb} alt="" /> : <span className="frame-ph" />}
                    </span>
                    <span className="frame-l">{h.label}</span>
                  </button>
                </li>
              ))}
              {working && (
                <li aria-hidden>
                  <span className="frame frame-next">
                    <span className="frame-pic">
                      <span className="frame-ph" />
                    </span>
                    <span className="frame-l">Developing…</span>
                  </span>
                </li>
              )}
              <li className="strip-roll" aria-hidden>
                <Roll mood={mood} size={46} />
              </li>
            </ol>
          </nav>
        </div>
      </main>

      <aside className="rack-col" aria-label="Controls">
        <button type="button" className="sheet-grip" aria-label="Resize controls" onClick={() => setSheet((s) => (s === "peek" ? "half" : s === "half" ? "full" : "peek"))}>
          <span />
        </button>
        <div className="rack-tabs">
          <div className="seg-track" role="tablist" aria-label="Rack view">
            <button type="button" role="tab" aria-selected={tab === "rack"} onClick={() => setTab("rack")}>
              Controls
            </button>
            <button type="button" role="tab" aria-selected={tab === "program"} onClick={() => setTab("program")} disabled={!program}>
              Program
            </button>
          </div>
          <span className="rack-source" data-live={look?.source === "live" || undefined}>
            {sourceLabel}
          </span>
        </div>
        <div className="rack-scroll">
          {program !== null && tab === "rack" ? (
            <HostContext.Provider value={host}>
              <Renderer
                key={look?.key}
                response={program}
                library={library}
                isStreaming={streaming}
                initialState={restore}
                toolProvider={tools}
                onStateUpdate={(s) => {
                  const only = Object.fromEntries(Object.entries(s).filter(([k]) => k.startsWith("$")));
                  stateStore.set(only);
                }}
              />
            </HostContext.Provider>
          ) : null}
          {program !== null && tab === "program" ? <ProgramView program={program} store={stateStore} /> : null}
          {program === null && (
            <div className="rack-empty">
              <div className="hello">
                <Roll mood={mood} size={84} />
                <p className="bubble">
                  {replayMode
                    ? "Hi, I'm Roll. Pick a recorded look below. The knobs it hands you are live."
                    : "Hi, I'm Roll. Tell me how this photo should feel, and I'll develop it and hand you the controls."}
                </p>
              </div>
              <h2>From the film</h2>
              <p>The looks and edits the demo film shows, replayed from their recordings.</p>
              <ul className="try" aria-label="From the film">
                {filmReplays.map((r) => (
                  <li key={r.id}>
                    <button type="button" className="try-chip" onClick={() => void playReplay(r)} disabled={!!busy}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={sampleById(r.sample).thumb} alt="" />
                      <span className="try-p">“{r.prompt}”</span>
                      <span className="try-t">{r.follow?.some((f) => f.prompt === FILM_FOLLOW) ? `${r.title}, then “${FILM_FOLLOW}”` : r.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <h2>Looks I developed earlier</h2>
              <p>Real model replies, replayed at the speed they arrived.</p>
              <ul className="try" aria-label="Recorded looks">
                {replays.filter((r) => !r.gen && !FILM.includes(r.id)).map((r) => (
                  <li key={r.id}>
                    <button type="button" className="try-chip" onClick={() => void playReplay(r)} disabled={!!busy}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={sampleById(r.sample).thumb} alt="" />
                      <span className="try-p">“{r.prompt}”</span>
                      <span className="try-t">{r.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <h2>Content edits</h2>
              <p>{replayMode ? "Recorded on a local GPU with FLUX.2 klein." : "Removal runs right here in your browser. Fills were recorded on a local GPU with FLUX.2 klein."}</p>
              <ul className="try" aria-label="Recorded content edits">
                {replays.filter((r) => r.gen && !FILM.includes(r.id)).map((r) => (
                  <li key={r.id}>
                    <button type="button" className="try-chip" onClick={() => void playReplay(r)} disabled={!!busy}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={sampleById(r.sample).thumb} alt="" />
                      <span className="try-p">“{r.prompt}”</span>
                      <span className="try-t">{r.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="rack-privacy">
                <Icon name="lock" /> The model gets a five-line text summary of the photo. The pixels stay in this browser; a fill sends a crop only to your own GPU.
              </p>
            </div>
          )}
        </div>
        {look?.program && !streaming && (
          <div className="rack-foot">
            <button type="button" className="btn" data-variant="secondary" onClick={() => saveLook()}>
              <Icon name="bookmark" /> Save look
            </button>
            <button type="button" className="btn" data-variant="secondary" onClick={() => void copyLink()} title="A link to this look: the program and the knob positions, never the photo">
              <Icon name="link" /> Copy link
            </button>
          </div>
        )}
      </aside>

      {batchFor && <Batch preset={batchFor} current={photo} onClose={() => setBatchFor(null)} onDone={(n) => flash(`Applied “${batchFor.name}” to ${n} photos. 0 model calls.`)} />}
      {toast && (
        <div className="toast" data-tone={toast.tone} role="status">
          {toast.text}
        </div>
      )}
    </div>
  );
}
