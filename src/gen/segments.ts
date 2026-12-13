// Word masks: CLIPSeg (Apache-2.0) scores every pixel against a few words at once ("sky", "person", "power lines").
// This file is the pure half: probabilities to masks, blobs (so "person ×3" can be three chips), what the text model
// is told about the photo, and the words people use for things.

import type { Img } from "@/engine/cpu";
import type { Mask, Rect } from "./mask";

/** one connected region of a word's mask */
export type Blob = { id: string; word: string; area: number; box: { x: number; y: number; w: number; h: number }; mask: Mask };
export type Found = { word: string; area: number; blobs: Blob[]; prob: Mask };

/** what the studio looks for in every photo, so the text model hears "sky 31%, person ×3" */
export const SCAN = ["sky", "person", "car", "building", "tree", "water", "road", "grass", "table", "chair", "food", "dog", "mountain"];

// what people (and the model) call things → the word CLIPSeg is asked about
const WORDS: Record<string, string[]> = {
  person: ["person", "people", "persons", "man", "men", "woman", "women", "tourist", "tourists", "pedestrian", "pedestrians", "passersby", "crowd", "guy", "girl", "boy", "kid", "kids", "child", "children", "someone", "figure", "figures", "photobomber", "photobombers"],
  car: ["car", "cars", "vehicle", "vehicles", "traffic", "van", "taxi"],
  sky: ["sky", "skies", "clouds"],
  tree: ["tree", "trees", "foliage", "bushes", "hedge", "hedges", "leaves", "greenery"],
  building: ["building", "buildings", "house", "houses", "facade"],
  ground: ["ground", "floor", "pavement", "sidewalk"],
  table: ["table", "tabletop", "desk", "tablecloth", "table cloth"],
  grass: ["grass", "lawn", "field", "meadow"],
  chair: ["chair", "chairs", "stool", "stools", "seat", "seats", "armchair", "armchairs"],
  water: ["water", "lake", "sea", "ocean", "river"],
};

/** "the tourists in the background" → "person"; unknown words pass through ("power lines") */
export function canonical(word: string): string {
  const w = word
    .toLowerCase()
    .replace(/\b(in|on|at|from)\s+the\s+(background|foreground|left|right|middle|back|front|distance)\b/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/^\s*(the|all|every|those|these|that|this|a|an)\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
  for (const [name, list] of Object.entries(WORDS)) if (list.includes(w)) return name;
  return w;
}

/** a gen op's mask: a word, everything but a word ("not dog", "behind the dog", "background of the dog"), or a surface
 *  and the space above it, for putting something on it ("on table": the vase stands on the table and rises above it) */
export function parseMask(mask: string): { word: string; invert: boolean; above: boolean } {
  const m = /^\s*(?:not|everything but|all but|except|everything except|behind|background of|background behind)\s+(.+)$/i.exec(mask);
  if (m) return { word: canonical(m[1]), invert: true, above: false };
  const on = /^\s*(?:on top of|on|onto|upon)\s+(.+)$/i.exec(mask);
  if (on) return { word: canonical(on[1]), invert: false, above: true };
  return { word: canonical(mask), invert: false, above: false };
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** one query's logits (S×S) to a probability mask */
export function probMask(logits: Float32Array, q: number, S: number): Mask {
  const n = S * S;
  const data = new Uint8Array(n);
  for (let i = 0; i < n; i++) data[i] = Math.round(sigmoid(logits[q * n + i]) * 255);
  return { w: S, h: S, data };
}

/** 4-connected blobs above `t`, largest first; tiny ones dropped */
export function blobs(prob: Mask, word: string, t = 102, minArea = 0.002): Blob[] {
  const { w, h } = prob;
  const lab = new Int32Array(w * h).fill(-1);
  const out: Blob[] = [];
  const stack: number[] = [];
  for (let s = 0; s < w * h; s++) {
    if (lab[s] >= 0 || prob.data[s] < t) continue;
    const id = out.length;
    const px: number[] = [];
    lab[s] = id;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop()!;
      px.push(i);
      const x = i % w;
      const y = (i / w) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1])
        if (j >= 0 && lab[j] < 0 && prob.data[j] >= t) {
          lab[j] = id;
          stack.push(j);
        }
    }
    let x0 = w,
      y0 = h,
      x1 = 0,
      y1 = 0;
    const data = new Uint8Array(w * h);
    for (const i of px) {
      data[i] = prob.data[i];
      const x = i % w;
      const y = (i / w) | 0;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    out.push({ id: `${word}-${id}`, word, area: px.length / (w * h), box: { x: x0 / w, y: y0 / h, w: (x1 - x0 + 1) / w, h: (y1 - y0 + 1) / h }, mask: { w, h, data } });
  }
  return out
    .filter((b) => b.area >= minArea)
    .sort((a, b) => b.area - a.area)
    .map((b, i) => ({ ...b, id: `${word}-${i}` }));
}

/** the line the text model gets: "sky 31%, building 28%, person ×3" (largest first; countable things counted) */
export function describe(found: Found[], max = 8): string {
  const COUNT = new Set(["person", "car", "dog", "tree"]);
  return found
    .filter((f) => f.blobs.length && f.area >= 0.01)
    .sort((a, b) => b.area - a.area)
    .slice(0, max)
    .map((f) => (COUNT.has(f.word) && f.blobs.length > 1 ? `${f.word} ×${f.blobs.length}` : `${f.word} ${Math.max(1, Math.round(f.area * 100))}%`))
    .join(", ");
}

/** union of blobs (their probabilities) */
export function union(list: Blob[], w: number, h: number): Mask {
  const data = new Uint8Array(w * h);
  for (const b of list) for (let i = 0; i < data.length; i++) if (b.mask.data[i] > data[i]) data[i] = b.mask.data[i];
  return { w, h, data };
}

/**
 * Edge-aware refinement (a guided filter on luma): CLIPSeg's masks are 352² and soft; this snaps them to the photo's
 * edges (the skyline, a shoulder) at the guide's resolution. `mask` must already be the guide's size.
 */
export function refine(mask: Mask, guide: Img, r = 8, eps = 0.004): Mask {
  const { w, h } = mask;
  const n = w * h;
  const I = new Float32Array(n);
  const p = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    I[i] = (0.299 * guide.data[i * 4] + 0.587 * guide.data[i * 4 + 1] + 0.114 * guide.data[i * 4 + 2]) / 255;
    p[i] = mask.data[i] / 255;
  }
  const box = (src: Float32Array) => {
    const tmp = new Float32Array(n);
    const out = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      let s = 0;
      for (let x = -r; x <= r; x++) s += src[y * w + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        tmp[y * w + x] = s / (2 * r + 1);
        s += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = s / (2 * r + 1);
        s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
    return out;
  };
  const mul = (a: Float32Array, b: Float32Array) => a.map((v, i) => v * b[i]);
  const mI = box(I);
  const mp = box(p);
  const cov = box(mul(I, p)).map((v, i) => v - mI[i] * mp[i]);
  const vr = box(mul(I, I)).map((v, i) => v - mI[i] * mI[i]);
  const a = cov.map((v, i) => v / (vr[i] + eps));
  const b = mp.map((v, i) => v - a[i] * mI[i]);
  const ma = box(a);
  const mb = box(b);
  const data = new Uint8Array(n);
  for (let i = 0; i < n; i++) data[i] = Math.round(Math.min(1, Math.max(0, ma[i] * I[i] + mb[i])) * 255);
  return { w, h, data };
}

/** overlapping tiles (normalised) for a closer look at small things: cols × rows, each grown by `overlap` */
export function tiles(cols = 3, rows = 2, overlap = 0.12): Rect[] {
  const out: Rect[] = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x0 = Math.max(0, c / cols - overlap / 2);
      const y0 = Math.max(0, r / rows - overlap / 2);
      const x1 = Math.min(1, (c + 1) / cols + overlap / 2);
      const y1 = Math.min(1, (r + 1) / rows + overlap / 2);
      out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
  return out;
}

/** max of `tile` (a probability mask of `rect`) into `acc` (the whole frame), in place */
export function mergeTile(acc: Mask, tile: Mask, rect: Rect) {
  const x0 = Math.floor(rect.x * acc.w);
  const y0 = Math.floor(rect.y * acc.h);
  const x1 = Math.min(acc.w, Math.ceil((rect.x + rect.w) * acc.w));
  const y1 = Math.min(acc.h, Math.ceil((rect.y + rect.h) * acc.h));
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const tx = Math.min(tile.w - 1, Math.max(0, Math.floor((((x + 0.5) / acc.w - rect.x) / rect.w) * tile.w)));
      const ty = Math.min(tile.h - 1, Math.max(0, Math.floor((((y + 0.5) / acc.h - rect.y) / rect.h) * tile.h)));
      const v = tile.data[ty * tile.w + tx];
      const i = y * acc.w + x;
      if (v > acc.data[i]) acc.data[i] = v;
    }
}
