// The CPU reference renderer: the same recipe, the same packed uniforms, the TypeScript kernels. Slow, exact,
// used by the tests (and nothing else).

import { clamp01, type Vec3 } from "./color";
import { KERNELS, type CpuCtx } from "./kernels";
import { OPS, geometry, pack, type Op, type OpSpec, type Packed } from "./ops";
import { activeOps } from "./shader";

export type Img = { w: number; h: number; data: Uint8Array | Uint8ClampedArray };

/** GL_LINEAR + CLAMP_TO_EDGE, the way the GPU samples a texture at (u, v) in 0..1. */
export function sample(img: Img, u: number, v: number): Vec3 {
  const x = u * img.w - 0.5;
  const y = v * img.h - 0.5;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const at = (xx: number, yy: number, ch: number) => {
    const cx = Math.min(img.w - 1, Math.max(0, xx));
    const cy = Math.min(img.h - 1, Math.max(0, yy));
    return img.data[(cy * img.w + cx) * 4 + ch] / 255;
  };
  return [0, 1, 2].map((ch) => {
    const a = at(x0, y0, ch) * (1 - fx) + at(x0 + 1, y0, ch) * fx;
    const b = at(x0, y0 + 1, ch) * (1 - fx) + at(x0 + 1, y0 + 1, ch) * fx;
    return a * (1 - fy) + b * fy;
  }) as Vec3;
}

export function renderCPU(src: Img, blurM: Img, blurL: Img, ops: Op[], split = 0): Img {
  const g = geometry(ops, src.w, src.h);
  const W = g.outW;
  const H = g.outH;
  const frame = { aspect: W / H, longEdge: Math.max(W, H) };
  const active = activeOps(ops);
  const packed: Packed[] = active.map((o) => pack(o, frame));
  const out = new Uint8ClampedArray(W * H * 4);
  const tex = { x: 1 / src.w, y: 1 / src.h };
  const clamp3 = (c: Vec3) => c.map(clamp01) as Vec3;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const p: [number, number] = [(x + 0.5) / W, (y + 0.5) / H];
      const ps: [number, number] = [g.rect[0] + p[0] * g.rect[2], g.rect[1] + p[1] * g.rect[3]];
      const srcC = sample(src, ps[0], ps[1]);
      let c = srcC;
      const ctxBase: CpuCtx = { p, pix: [x + 0.5, y + 0.5], full: [W, H] };
      const M = sample(blurM, ps[0], ps[1]);
      const L = sample(blurL, ps[0], ps[1]);
      const nb = [
        sample(src, ps[0] + tex.x, ps[1]),
        sample(src, ps[0] - tex.x, ps[1]),
        sample(src, ps[0], ps[1] + tex.y),
        sample(src, ps[0], ps[1] - tex.y),
      ];
      const S = [0, 1, 2].map((i) => (nb[0][i] + nb[1][i] + nb[2][i] + nb[3][i]) * 0.25) as Vec3;
      const ctxOf = (i: number): CpuCtx => ({ ...ctxBase, curve: packed[i].curve, lut: packed[i].lut });
      const pre = (upTo: number, v: Vec3) => {
        let b = v;
        for (let j = 0; j < upTo; j++) if ((OPS[active[j].op] as OpSpec).kind === "color") b = clamp3(KERNELS[active[j].op].cpu(b, packed[j].f, ctxOf(j), b));
        return b;
      };
      for (let i = 0; i < active.length; i++) {
        const k = KERNELS[active[i].op];
        const b = k.cpuSample ? pre(i, k.cpuSample({ M, L, S }, packed[i].f)) : c;
        c = clamp3(k.cpu(c, packed[i].f, ctxOf(i), b));
      }
      if (p[0] < g.band[0] || p[0] > g.band[2] || p[1] < g.band[1] || p[1] > g.band[3]) c = [0.02, 0.02, 0.02];
      if (x + 0.5 < split * W) c = srcC;
      const o = (y * W + x) * 4;
      out[o] = Math.round(c[0] * 255);
      out[o + 1] = Math.round(c[1] * 255);
      out[o + 2] = Math.round(c[2] * 255);
      out[o + 3] = 255;
    }
  return { w: W, h: H, data: out };
}

/** Low-res box downscale + separable gaussian, the CPU twin of Pipeline's blur passes. */
export function blurCPU(src: Img, sigmaFrac: number, maxEdge = BLUR_EDGE): Img {
  const s = Math.min(1, maxEdge / Math.max(src.w, src.h));
  const w = Math.max(1, Math.round(src.w * s));
  const h = Math.max(1, Math.round(src.h * s));
  const small = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * src.w) / w);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * src.w) / w));
      const y0 = Math.floor((y * src.h) / h);
      const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * src.h) / h));
      for (let ch = 0; ch < 3; ch++) {
        let sum = 0;
        for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) sum += src.data[(yy * src.w + xx) * 4 + ch];
        small[(y * w + x) * 3 + ch] = sum / ((x1 - x0) * (y1 - y0) * 255);
      }
    }
  const weights = gaussian(sigmaFrac * Math.max(w, h));
  const pass = (inp: Float32Array, dx: number, dy: number) => {
    const out = new Float32Array(inp.length);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        for (let ch = 0; ch < 3; ch++) {
          let acc = 0;
          for (let k = -weights.length + 1; k < weights.length; k++) {
            const xx = Math.min(w - 1, Math.max(0, x + k * dx));
            const yy = Math.min(h - 1, Math.max(0, y + k * dy));
            acc += inp[(yy * w + xx) * 3 + ch] * weights[Math.abs(k)];
          }
          out[(y * w + x) * 3 + ch] = acc;
        }
    return out;
  };
  const res = pass(pass(small, 1, 0), 0, 1);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = Math.round(res[i * 3] * 255);
    data[i * 4 + 1] = Math.round(res[i * 3 + 1] * 255);
    data[i * 4 + 2] = Math.round(res[i * 3 + 2] * 255);
    data[i * 4 + 3] = 255;
  }
  return { w, h, data };
}

export const BLUR_EDGE = 384;
export const SIGMA_M = 0.012;
export const SIGMA_L = 0.045;
export const MAX_TAPS = 64;

/** Half a normalised gaussian kernel (index 0 = centre), at most MAX_TAPS long. */
export function gaussian(sigma: number): number[] {
  const s = Math.max(0.3, sigma);
  const n = Math.min(MAX_TAPS, Math.ceil(s * 3) + 1);
  const w = Array.from({ length: n }, (_, i) => Math.exp(-(i * i) / (2 * s * s)));
  const sum = w[0] + 2 * w.slice(1).reduce((a, b) => a + b, 0);
  return w.map((x) => x / sum);
}
