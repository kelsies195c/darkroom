// On-device vision: CLIPSeg (word masks), SlimSAM (exact edges for fill masks) and MI-GAN (removal), Apache/MIT, run
// with onnxruntime-web (WebGPU when the browser has it, WebAssembly otherwise). Weights download once from Hugging Face and stay in the browser's
// cache. The photo never leaves the device for these.

import type { Img } from "@/engine/cpu";
import { batch, makeTokenizer, type ClipTokenizer } from "./clipBpe";
import { cutImg, cutMask, grow, resampleMask, type Mask } from "./mask";
import { blobs, mergeTile, probMask, tiles, type Blob, type Found } from "./segments";

type Ort = typeof import("onnxruntime-web");
type Session = import("onnxruntime-web").InferenceSession;

const BASE = (process.env.NEXT_PUBLIC_DARKROOM_MODEL_BASE || "https://huggingface.co").replace(/\/$/, "");
export const MODELS = {
  clipseg: { url: `${BASE}/Xenova/clipseg-rd64-refined/resolve/main/onnx/model_quantized.onnx`, mb: 139, label: "the word-mask model" },
  tokenizer: { url: `${BASE}/Xenova/clipseg-rd64-refined/resolve/main/tokenizer.json`, mb: 2, label: "the word-mask model" },
  migan: { url: `${BASE}/andraniksargsyan/migan/resolve/main/migan_pipeline_v2.onnx`, mb: 28, label: "the removal model" },
  samEnc: { url: `${BASE}/Xenova/slimsam-77-uniform/resolve/main/onnx/vision_encoder_quantized.onnx`, mb: 9, label: "the edge model" },
  samDec: { url: `${BASE}/Xenova/slimsam-77-uniform/resolve/main/onnx/prompt_encoder_mask_decoder_quantized.onnx`, mb: 5, label: "the edge model" },
} as const;
type SessionKey = "clipseg" | "migan" | "samEnc" | "samDec";
const CACHE = "darkroom-models-v1";

export type Progress = (text: string | null) => void;

let ortP: Promise<Ort> | null = null;
function ort(): Promise<Ort> {
  return (ortP ??= import("onnxruntime-web").then((o) => {
    o.env.wasm.wasmPaths = "/ort/";
    o.env.wasm.numThreads = typeof crossOriginIsolated !== "undefined" && crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
    o.env.logLevel = "error";
    return o;
  }));
}

async function download(key: keyof typeof MODELS, progress?: Progress): Promise<ArrayBuffer> {
  const m = MODELS[key];
  const cache = typeof caches !== "undefined" ? await caches.open(CACHE).catch(() => null) : null;
  const hit = await cache?.match(m.url);
  if (hit) return hit.arrayBuffer();
  progress?.(`Downloading ${m.label} (${m.mb} MB, once)…`);
  const res = await fetch(m.url);
  if (!res.ok) throw new Error(`Couldn't download ${m.label} (${res.status}).`);
  // stream it into the cache and read it back once: one copy in memory, not three
  if (cache) {
    const stored = await cache
      .put(m.url, res.clone())
      .then(() => cache.match(m.url))
      .catch(() => undefined);
    if (stored) return stored.arrayBuffer();
  }
  return res.arrayBuffer();
}

// a session runs one inference at a time (a second run while one is going fails): every run goes through this queue
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => {});
  return run;
}

const sessions = new Map<string, Promise<Session>>();
async function session(key: SessionKey, progress?: Progress): Promise<Session> {
  let p = sessions.get(key);
  if (!p) {
    p = (async () => {
      const [o, buf] = await Promise.all([ort(), download(key, progress)]);
      progress?.(`Starting ${MODELS[key].label}…`);
      // SAM's encoder output feeds its decoder directly: keep both on the CPU, so the tensors stay readable
      const gpu = typeof navigator !== "undefined" && "gpu" in navigator && !key.startsWith("sam");
      // SAM's encoder is the largest run: no memory arena, so its activations are freed after it (a phone or a busy
      // laptop has little to spare)
      const lean = key.startsWith("sam") ? { enableCpuMemArena: false, enableMemPattern: false } : {};
      try {
        return await o.InferenceSession.create(new Uint8Array(buf), { executionProviders: gpu ? ["webgpu", "wasm"] : ["wasm"], logSeverityLevel: 3, ...lean });
      } catch {
        return await o.InferenceSession.create(new Uint8Array(buf), { executionProviders: ["wasm"], logSeverityLevel: 3, ...lean });
      }
    })();
    sessions.set(key, p);
    p.catch(() => sessions.delete(key));
  }
  return p;
}

let tokP: Promise<ClipTokenizer> | null = null;
const tokenizer = (progress?: Progress) => (tokP ??= download("tokenizer", progress).then((b) => makeTokenizer(JSON.parse(new TextDecoder().decode(b)))));

const S = 352;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

async function clip(img: Img, words: string[], progress?: Progress): Promise<Float32Array> {
  const [o, s, tok] = await Promise.all([ort(), session("clipseg", progress), tokenizer(progress)]);
  const small = img.w === S && img.h === S ? img : cutImg(img, { x: 0, y: 0, w: 1, h: 1 }, S, S);
  const px = new Float32Array(3 * S * S);
  for (let i = 0; i < S * S; i++) for (let c = 0; c < 3; c++) px[c * S * S + i] = (small.data[i * 4 + c] / 255 - MEAN[c]) / STD[c];
  const b = batch(words, tok);
  const out = await exclusive(() => s.run({
    input_ids: new o.Tensor("int64", BigInt64Array.from(b.ids.flat().map(BigInt)), [words.length, b.len]),
    attention_mask: new o.Tensor("int64", BigInt64Array.from(b.mask.flat().map(BigInt)), [words.length, b.len]),
    pixel_values: new o.Tensor("float32", px, [1, 3, S, S]),
  }));
  return (await out.logits.getData()) as Float32Array;
}

/** CLIPSeg over the whole photo for several words at once: a probability mask (352²) and blobs per word */
export async function scan(img: Img, words: string[], progress?: Progress): Promise<Found[]> {
  progress?.("Finding it in the photo…");
  const logits = await clip(img, words, progress);
  progress?.(null);
  return words.map((word, q) => {
    const prob = probMask(logits, q, S);
    const bl = blobs(prob, word);
    return { word, prob, blobs: bl, area: bl.reduce((a, x) => a + x.area, 0) };
  });
}

/** One word, looked for closely: the whole frame plus twelve overlapping tiles, so distant people and small things
 *  are found too (13 runs). The probability map is 704² over the frame. */
export async function scanFine(img: Img, word: string, progress?: Progress): Promise<Found> {
  const acc = resampleMask(probMask(await clip(img, [word], progress), 0, S), 2 * S, 2 * S);
  const list = tiles(4, 3);
  for (let k = 0; k < list.length; k++) {
    progress?.(`Looking closely for “${word}” (${k + 1}/${list.length})…`);
    const r = list[k];
    mergeTile(acc, probMask(await clip(cutImg(img, r, S, S), [word]), 0, S), r);
  }
  progress?.(null);
  // tiles see small things at low confidence: a lower bar than the whole-frame scan (tuned on the street sample)
  const bl = blobs(acc, word, 70, 0.0002).slice(0, 12);
  return { word, prob: acc, blobs: bl, area: bl.reduce((a, x) => a + x.area, 0) };
}

/** MI-GAN: fill `hole` (255 = remove) from its surroundings; any size, same size back */
export async function inpaint(img: Img, hole: Mask, progress?: Progress): Promise<Img> {
  const [o, s] = await Promise.all([ort(), session("migan", progress)]);
  progress?.("Removing it on your device…");
  const { w, h } = img;
  const chw = new Uint8Array(3 * w * h);
  const keep = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) chw[c * w * h + i] = img.data[i * 4 + c];
    // MI-GAN wants a binary mask where 255 = known pixels
    keep[i] = hole.data[i] >= 128 ? 0 : 255;
  }
  const out = await exclusive(() => s.run({ image: new o.Tensor("uint8", chw, [1, 3, h, w]), mask: new o.Tensor("uint8", keep, [1, 1, h, w]) }));
  const r = (await out.result.getData()) as Uint8Array;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) data[i * 4 + c] = r[c * w * h + i];
    data[i * 4 + 3] = 255;
  }
  progress?.(null);
  return { w, h, data };
}

// ---- SlimSAM (Apache-2.0): the exact outline of each area a fill uses, from point prompts inside CLIPSeg's blob

const embeds = new WeakMap<Img, Promise<{ emb: import("onnxruntime-web").Tensor; pos: import("onnxruntime-web").Tensor; scale: number }>>();
function samEncode(img: Img, progress?: Progress) {
  let p = embeds.get(img);
  if (!p) {
    p = (async () => {
      const [o, enc] = await Promise.all([ort(), session("samEnc", progress)]);
      progress?.("Finding the exact edges…");
      const N = 1024;
      const scale = N / Math.max(img.w, img.h);
      const rw = Math.round(img.w * scale);
      const rh = Math.round(img.h * scale);
      const r = cutImg(img, { x: 0, y: 0, w: 1, h: 1 }, rw, rh);
      // the model takes the photo's long side at 1024 px, padded at the right and bottom
      const px = new Float32Array(3 * N * N);
      for (let y = 0; y < rh; y++)
        for (let x = 0; x < rw; x++) {
          const i = y * rw + x;
          for (let c = 0; c < 3; c++) px[c * N * N + y * N + x] = (r.data[i * 4 + c] / 255 - MEAN[c]) / STD[c];
        }
      const out = await exclusive(() => enc.run({ pixel_values: new o.Tensor("float32", px, [1, 3, N, N]) }));
      return { emb: out.image_embeddings, pos: out.image_positional_embeddings, scale };
    })();
    embeds.set(img, p);
    p.catch(() => embeds.delete(img));
  }
  return p;
}

/** three points well inside a blob (20%, 50% and 80% through its core), in 0..1 of the photo */
export function interiorPoints(m: Mask): [number, number][] {
  let core = m;
  for (const r of [12, 8, 5, 3, 1, 0]) {
    const c = r ? grow(m, -r) : m;
    if (c.data.some((v) => v >= 128)) {
      core = c;
      break;
    }
  }
  const pts: number[] = [];
  for (let i = 0; i < core.data.length; i++) if (core.data[i] >= 128) pts.push(i);
  if (!pts.length) return [];
  return [0.2, 0.5, 0.8].map((q) => {
    const i = pts[Math.floor(q * (pts.length - 1))];
    return [((i % core.w) + 0.5) / core.w, (Math.floor(i / core.w) + 0.5) / core.h];
  });
}

/** SlimSAM's mask for each blob, unioned, at the photo's size (255 = inside) */
export async function samRefine(img: Img, list: Blob[], progress?: Progress): Promise<Mask> {
  const e = await samEncode(img, progress);
  const [o, dec] = await Promise.all([ort(), session("samDec", progress)]);
  const out: Mask = { w: img.w, h: img.h, data: new Uint8Array(img.w * img.h) };
  for (const b of list) {
    const pts = interiorPoints(b.mask);
    if (!pts.length) continue;
    const flat = new Float32Array(pts.flatMap(([x, y]) => [x * img.w * e.scale, y * img.h * e.scale]));
    const r = await exclusive(() =>
      dec.run({
        input_points: new o.Tensor("float32", flat, [1, 1, pts.length, 2]),
        input_labels: new o.Tensor("int64", BigInt64Array.from(pts.map(() => 1n)), [1, 1, pts.length]),
        image_embeddings: e.emb,
        image_positional_embeddings: e.pos,
      }),
    );
    const iou = (await r.iou_scores.getData()) as Float32Array;
    const [, , n, mh, mw] = r.pred_masks.dims as number[];
    let best = 0;
    for (let k = 1; k < n; k++) if (iou[k] > iou[best]) best = k;
    const lo = (await r.pred_masks.getData()) as Float32Array;
    // low-res logits (256² over the padded 1024² frame) -> the photo's part of it -> the photo's size
    const m: Mask = { w: mw, h: mh, data: new Uint8Array(mw * mh) };
    for (let i = 0; i < mw * mh; i++) m.data[i] = Math.max(0, Math.min(255, Math.round(128 + lo[best * mw * mh + i] * 32)));
    const part = cutMask(m, { x: 0, y: 0, w: (img.w * e.scale) / 1024, h: (img.h * e.scale) / 1024 }, img.w, img.h);
    for (let i = 0; i < part.data.length; i++) if (part.data[i] >= 128) out.data[i] = 255;
  }
  progress?.(null);
  return out;
}

/** which of the models are already in this browser (no download needed) */
export async function cached(): Promise<Record<"clipseg" | "migan", boolean>> {
  const cache = typeof caches !== "undefined" ? await caches.open(CACHE).catch(() => null) : null;
  return { clipseg: !!(await cache?.match(MODELS.clipseg.url)), migan: !!(await cache?.match(MODELS.migan.url)) };
}
