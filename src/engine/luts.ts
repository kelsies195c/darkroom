// Tables the shader samples: the tone curve (256 x RGBA) and the generated 3D LUT looks (33^3 x RGBA).

import { chroma, clamp01, luma, mix, smoothstep, type Vec3 } from "./color";

export type CurvePoint = [number, number];

/** Monotone cubic (Fritsch-Carlson) through the points; flat outside them. */
export function evalCurve(points: CurvePoint[], x: number): number {
  const pts = points.length >= 2 ? points : ([[0, 0], [1, 1]] as CurvePoint[]);
  const n = pts.length;
  if (x <= pts[0][0]) return pts[0][1];
  if (x >= pts[n - 1][0]) return pts[n - 1][1];
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0];
    d.push(dx > 1e-6 ? (pts[i + 1][1] - pts[i][1]) / dx : 0);
  }
  const m: number[] = [d[0]];
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  let i = 0;
  while (i < n - 2 && x > pts[i + 1][0]) i++;
  const h = pts[i + 1][0] - pts[i][0];
  if (h <= 1e-6) return pts[i + 1][1];
  const t = (x - pts[i][0]) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return clamp01(
    (2 * t3 - 3 * t2 + 1) * pts[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * pts[i + 1][1] + (t3 - t2) * h * m[i + 1],
  );
}

/** Channel curve after the master curve, as 256 RGBA8 entries. */
export function buildCurveTable(rgb: CurvePoint[], r: CurvePoint[], g: CurvePoint[], b: CurvePoint[]): Uint8Array {
  const out = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const m = evalCurve(rgb, i / 255);
    out[i * 4] = Math.round(evalCurve(r, m) * 255);
    out[i * 4 + 1] = Math.round(evalCurve(g, m) * 255);
    out[i * 4 + 2] = Math.round(evalCurve(b, m) * 255);
    out[i * 4 + 3] = 255;
  }
  return out;
}

const sat = (c: Vec3, s: number): Vec3 => {
  const l = luma(c);
  return c.map((x) => clamp01(mix(l, x, s))) as Vec3;
};
const add = (c: Vec3, v: Vec3, k: number): Vec3 => c.map((x, i) => clamp01(x + v[i] * k)) as Vec3;
const sCurve = (x: number, k: number) => clamp01(mix(x, smoothstep(0, 1, x), k));

/** Each look is a plain function of the colour; the LUT is just its sampled table. */
export const LUT_LOOKS: Record<string, (c: Vec3) => Vec3> = {
  "teal-orange": (c) => {
    const l = luma(c);
    let o = add(c, chroma(190), 0.32 * (1 - l) * (1 - l));
    o = add(o, chroma(32), 0.28 * l * l);
    return sat(o.map((x) => sCurve(x, 0.35)) as Vec3, 1.05);
  },
  "bleach-bypass": (c) => {
    const l = luma(c);
    const o = c.map((x) => mix(x, l, 0.55)) as Vec3;
    return o.map((x) => sCurve(x, 0.8)) as Vec3;
  },
  "warm-print": (c) => {
    const o: Vec3 = [c[0] * 1.06 + 0.02, c[1] * 1.0 + 0.01, c[2] * 0.88];
    return sat(o.map((x) => clamp01(sCurve(x, 0.25))) as Vec3, 1.12);
  },
  "cool-matte": (c) => {
    const o = c.map((x) => 0.08 + x * 0.86) as Vec3;
    return sat(add(o, chroma(205), 0.12), 0.82);
  },
  "cross-process": (c) => [clamp01(sCurve(c[0], 0.6)), clamp01(c[1] * 1.05 + 0.02), clamp01(c[2] * 0.75 + 0.12)],
  kodachrome: (c) => {
    const o: Vec3 = [sCurve(c[0], 0.45), sCurve(c[1], 0.35), sCurve(c[2], 0.3) * 0.95];
    return sat(add(o, chroma(18), 0.06), 1.25);
  },
  "faded-film": (c) => {
    const o = c.map((x) => 0.1 + x * 0.8) as Vec3;
    return sat(add(o, chroma(45), 0.05), 0.78);
  },
  noir: (c) => {
    const l = sCurve(luma(c), 0.9);
    return [l, l, l];
  },
};

const lutCache = new Map<string, { size: number; data: Uint8Array }>();

export function buildLut3d(look: string, size = 33): { size: number; data: Uint8Array } {
  const key = `${look}:${size}`;
  const hit = lutCache.get(key);
  if (hit) return hit;
  const fn = LUT_LOOKS[look] ?? LUT_LOOKS["teal-orange"];
  const data = new Uint8Array(size * size * size * 4);
  let i = 0;
  // x = red fastest, then green, then blue (texImage3D order: width, height, depth)
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        const o = fn([r / (size - 1), g / (size - 1), b / (size - 1)]);
        data[i++] = Math.round(clamp01(o[0]) * 255);
        data[i++] = Math.round(clamp01(o[1]) * 255);
        data[i++] = Math.round(clamp01(o[2]) * 255);
        data[i++] = 255;
      }
  const out = { size, data };
  lutCache.set(key, out);
  return out;
}
