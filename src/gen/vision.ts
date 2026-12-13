// On-device vision: CLIPSeg (word masks) and MI-GAN (removal), both Apache/MIT, run with onnxruntime-web (WebGPU when
// the browser has it, WebAssembly otherwise). Weights download once from Hugging Face and stay in the browser's
// cache. The photo never leaves the device for these.

import type { Img } from "@/engine/cpu";
import { batch, makeTokenizer, type ClipTokenizer } from "./clipBpe";
import { cutImg, type Mask } from "./mask";
import { blobs, mergeTile, probMask, tiles, type Found } from "./segments";
import { resampleMask } from "./mask";

type Ort = typeof import("onnxruntime-web");
type Session = import("onnxruntime-web").InferenceSession;

const BASE = (process.env.NEXT_PUBLIC_DARKROOM_MODEL_BASE || "https://huggingface.co").replace(/\/$/, "");
export const MODELS = {
  clipseg: { url: `${BASE}/Xenova/clipseg-rd64-refined/resolve/main/onnx/model_quantized.onnx`, mb: 139, label: "the word-mask model" },
  tokenizer: { url: `${BASE}/Xenova/clipseg-rd64-refined/resolve/main/tokenizer.json`, mb: 2, label: "the word-mask model" },
  migan: { url: `${BASE}/andraniksargsyan/migan/resolve/main/migan_pipeline_v2.onnx`, mb: 28, label: "the removal model" },
} as const;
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
async function session(key: "clipseg" | "migan", progress?: Progress): Promise<Session> {
  let p = sessions.get(key);
  if (!p) {
    p = (async () => {
      const [o, buf] = await Promise.all([ort(), download(key, progress)]);
      progress?.(`Starting ${MODELS[key].label}…`);
      const gpu = typeof navigator !== "undefined" && "gpu" in navigator;
      try {
        return await o.InferenceSession.create(new Uint8Array(buf), { executionProviders: gpu ? ["webgpu", "wasm"] : ["wasm"], logSeverityLevel: 3 });
      } catch {
        return await o.InferenceSession.create(new Uint8Array(buf), { executionProviders: ["wasm"], logSeverityLevel: 3 });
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

/** which of the models are already in this browser (no download needed) */
export async function cached(): Promise<Record<"clipseg" | "migan", boolean>> {
  const cache = typeof caches !== "undefined" ? await caches.open(CACHE).catch(() => null) : null;
  return { clipseg: !!(await cache?.match(MODELS.clipseg.url)), migan: !!(await cache?.match(MODELS.migan.url)) };
}
