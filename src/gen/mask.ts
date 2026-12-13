// Masks and compositing for generative layers. Pure typed-array code: it runs once per edit (not per frame), on the
// preview and on the full-size export, and it is its own CPU reference in the tests.

import type { Img } from "@/engine/cpu";

/** 0..255 coverage; 255 = edit here */
export type Mask = { w: number; h: number; data: Uint8Array };
/** a rectangle in normalised source coordinates (0..1) */
export type Rect = { x: number; y: number; w: number; h: number };

export const emptyMask = (w: number, h: number): Mask => ({ w, h, data: new Uint8Array(w * h) });

export function coverage(m: Mask): number {
  let n = 0;
  for (let i = 0; i < m.data.length; i++) n += m.data[i];
  return n / (255 * m.data.length || 1);
}

/** bounding box of pixels at or above `t`, in mask pixels; null if empty */
export function bbox(m: Mask, t = 128): { x: number; y: number; w: number; h: number } | null {
  let x0 = m.w,
    y0 = m.h,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < m.h; y++)
    for (let x = 0; x < m.w; x++)
      if (m.data[y * m.w + x] >= t) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** separable running max (grow) or min (shrink) with radius r; r < 0 shrinks */
export function grow(m: Mask, r: number): Mask {
  const R = Math.round(Math.abs(r));
  if (!R) return { ...m, data: m.data.slice() };
  const pick = r > 0 ? Math.max : Math.min;
  const pass = (src: Uint8Array, w: number, h: number, horiz: boolean) => {
    const out = new Uint8Array(src.length);
    const n = horiz ? w : h;
    const lines = horiz ? h : w;
    for (let l = 0; l < lines; l++)
      for (let i = 0; i < n; i++) {
        let v = r > 0 ? 0 : 255;
        for (let k = Math.max(0, i - R); k <= Math.min(n - 1, i + R); k++) v = pick(v, src[horiz ? l * w + k : k * w + l]);
        out[horiz ? l * w + i : i * w + l] = v;
      }
    return out;
  };
  return { w: m.w, h: m.h, data: pass(pass(m.data, m.w, m.h, true), m.w, m.h, false) };
}

/** two box-blur passes per axis (a close, cheap Gaussian) with radius r: a soft edge, centred on the old one */
export function feather(m: Mask, r: number): Mask {
  const R = Math.round(r / 2);
  if (R < 1) return { ...m, data: m.data.slice() };
  let a = new Float32Array(m.data);
  const box = (src: Float32Array, horiz: boolean) => {
    const out = new Float32Array(src.length);
    const n = horiz ? m.w : m.h;
    const lines = horiz ? m.h : m.w;
    const at = (l: number, i: number) => (horiz ? l * m.w + i : i * m.w + l);
    for (let l = 0; l < lines; l++) {
      let sum = 0;
      // clamp-to-edge window of 2R+1
      for (let k = -R; k <= R; k++) sum += src[at(l, Math.min(n - 1, Math.max(0, k)))];
      for (let i = 0; i < n; i++) {
        out[at(l, i)] = sum / (2 * R + 1);
        sum += src[at(l, Math.min(n - 1, i + R + 1))] - src[at(l, Math.max(0, i - R))];
      }
    }
    return out;
  };
  for (let p = 0; p < 2; p++) a = box(box(a, true), false);
  const data = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) data[i] = Math.round(a[i]);
  return { w: m.w, h: m.h, data };
}

/** bilinear resample of a mask or an RGBA image */
export function resampleMask(m: Mask, w: number, h: number): Mask {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) out[y * w + x] = Math.round(bilinear(m.data, m.w, m.h, 1, 0, ((x + 0.5) / w) * m.w - 0.5, ((y + 0.5) / h) * m.h - 0.5));
  return { w, h, data: out };
}
export function resampleImg(img: Img, w: number, h: number): Img {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sx = ((x + 0.5) / w) * img.w - 0.5;
      const sy = ((y + 0.5) / h) * img.h - 0.5;
      for (let c = 0; c < 4; c++) out[(y * w + x) * 4 + c] = bilinear(img.data, img.w, img.h, 4, c, sx, sy);
    }
  return { w, h, data: out };
}

function bilinear(d: ArrayLike<number>, w: number, h: number, ch: number, c: number, x: number, y: number) {
  const cx = Math.min(w - 1, Math.max(0, x));
  const cy = Math.min(h - 1, Math.max(0, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;
  const a = d[(y0 * w + x0) * ch + c] * (1 - fx) + d[(y0 * w + x1) * ch + c] * fx;
  const b = d[(y1 * w + x0) * ch + c] * (1 - fx) + d[(y1 * w + x1) * ch + c] * fx;
  return a * (1 - fy) + b * fy;
}

// ---------------------------------------------------------------------------------------------------------------
// The crop sent to a model: the mask's box, padded for context, squared up a little, scaled to fit `maxEdge`
// (a small crop keeps the local GPU fast), sizes a multiple of 16.

export type Crop = { rect: Rect; px: { x: number; y: number; w: number; h: number }; outW: number; outH: number };

export function cropFor(box: { x: number; y: number; w: number; h: number } | null, W: number, H: number, pad = 0.35, maxEdge = 496, minEdge = 96): Crop {
  let { x, y, w, h } = box ?? { x: 0, y: 0, w: W, h: H };
  const px = Math.max(w, h) * pad;
  x -= px;
  y -= px;
  w += 2 * px;
  h += 2 * px;
  // no thinner than 1:2, so the model sees a scene, not a sliver
  if (w < h / 2) {
    x -= (h / 2 - w) / 2;
    w = h / 2;
  }
  if (h < w / 2) {
    y -= (w / 2 - h) / 2;
    h = w / 2;
  }
  w = Math.min(W, Math.max(w, Math.min(W, minEdge)));
  h = Math.min(H, Math.max(h, Math.min(H, minEdge)));
  x = Math.round(Math.min(W - w, Math.max(0, x)));
  y = Math.round(Math.min(H - h, Math.max(0, y)));
  w = Math.round(w);
  h = Math.round(h);
  const s = Math.min(1, maxEdge / Math.max(w, h));
  const r16 = (v: number) => Math.max(16, Math.floor(v / 16) * 16);
  return { rect: { x: x / W, y: y / H, w: w / W, h: h / H }, px: { x, y, w, h }, outW: r16(w * s), outH: r16(h * s) };
}

/** cut the crop out of a full image and scale it to (w, h) */
export function cutImg(img: Img, r: Rect, w: number, h: number): Img {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sx = (r.x + ((x + 0.5) / w) * r.w) * img.w - 0.5;
      const sy = (r.y + ((y + 0.5) / h) * r.h) * img.h - 0.5;
      for (let c = 0; c < 4; c++) out[(y * w + x) * 4 + c] = bilinear(img.data, img.w, img.h, 4, c, sx, sy);
    }
  return { w, h, data: out };
}
export function cutMask(m: Mask, r: Rect, w: number, h: number): Mask {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) out[y * w + x] = Math.round(bilinear(m.data, m.w, m.h, 1, 0, (r.x + ((x + 0.5) / w) * r.w) * m.w - 0.5, (r.y + ((y + 0.5) / h) * r.h) * m.h - 0.5));
  return { w, h, data: out };
}

// ---------------------------------------------------------------------------------------------------------------
// Colour matching at the seam: a generated patch can drift in exposure and white balance. Compare it with the
// original where the mask is empty (both should show the same scene there) and correct each channel's mean and
// spread before blending, so the edge disappears.

export function colorMatch(patch: Img, orig: Img, mask: Mask, weight?: Mask): Img {
  // all three are the same size (the crop)
  const s = [0, 0, 0, 0, 0, 0];
  const q = [0, 0, 0, 0, 0, 0];
  let n = 0;
  for (let i = 0; i < mask.data.length; i++) {
    if (mask.data[i] > 8) continue;
    for (let c = 0; c < 3; c++) {
      const a = patch.data[i * 4 + c];
      const b = orig.data[i * 4 + c];
      s[c] += a;
      q[c] += a * a;
      s[c + 3] += b;
      q[c + 3] += b * b;
    }
    n++;
  }
  if (n < 64) return patch;
  const gain = [0, 0, 0];
  const off = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const ma = s[c] / n;
    const mb = s[c + 3] / n;
    const sa = Math.sqrt(Math.max(1, q[c] / n - ma * ma));
    const sb = Math.sqrt(Math.max(1, q[c + 3] / n - mb * mb));
    // a gentle correction: the spread can't swing by more than ×1.5 either way
    gain[c] = Math.min(1.5, Math.max(1 / 1.5, sb / sa));
    off[c] = mb - ma * gain[c];
  }
  const out = new Uint8ClampedArray(patch.data.length);
  for (let i = 0; i < patch.data.length; i += 4) {
    const k = weight ? weight.data[i >> 2] / 255 : 1;
    for (let c = 0; c < 3; c++) out[i + c] = patch.data[i + c] + (patch.data[i + c] * gain[c] + off[c] - patch.data[i + c]) * k;
    out[i + 3] = 255;
  }
  return { w: patch.w, h: patch.h, data: out };
}

/** where a seam correction applies: fully at and outside the mask's edge, fading to nothing `r` px inside it (so a
 *  new sunset keeps its colours and only its border meets the photo's light) */
export function seamWeight(mask: Mask, r: number): Mask {
  const inner = feather(grow(mask, -r), r);
  const data = new Uint8Array(mask.data.length);
  for (let i = 0; i < data.length; i++) data[i] = 255 - inner.data[i];
  return { w: mask.w, h: mask.h, data };
}

/**
 * Blend `patch` into `base` (in place) inside `rect`, weighted by `mask` × strength. Patch and mask can be any size;
 * they are sampled bilinearly over the rect, so the same layer composites onto the preview and the full export.
 * Outside the mask the base is untouched, bit for bit.
 */
export function composite(base: Img, patch: Img, mask: Mask, rect: Rect, strength = 1) {
  const x0 = Math.max(0, Math.floor(rect.x * base.w));
  const y0 = Math.max(0, Math.floor(rect.y * base.h));
  const x1 = Math.min(base.w, Math.ceil((rect.x + rect.w) * base.w));
  const y1 = Math.min(base.h, Math.ceil((rect.y + rect.h) * base.h));
  const k = Math.min(1, Math.max(0, strength)) / 255;
  for (let y = y0; y < y1; y++) {
    const v = ((y + 0.5) / base.h - rect.y) / rect.h;
    for (let x = x0; x < x1; x++) {
      const u = ((x + 0.5) / base.w - rect.x) / rect.w;
      const a = bilinear(mask.data, mask.w, mask.h, 1, 0, u * mask.w - 0.5, v * mask.h - 0.5) * k;
      if (a <= 0) continue;
      const i = (y * base.w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const p = bilinear(patch.data, patch.w, patch.h, 4, c, u * patch.w - 0.5, v * patch.h - 0.5);
        base.data[i + c] = Math.round(base.data[i + c] * (1 - a) + p * a);
      }
    }
  }
}
