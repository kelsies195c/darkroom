// Colour helpers shared by the uniform packer and the CPU reference. Every formula here has a GLSL twin in
// kernels.ts; keep them identical or the shader tests fail.

export type Vec3 = [number, number, number];

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const fract = (x: number) => x - Math.floor(x);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
export const luma = (c: Vec3) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
export const toLin = (x: number) => (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
export const toSrgb = (x: number) => (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);

/** h in [0,1). Same arithmetic as the GLSL hsv2rgb. */
export function hsv2rgb(h: number, s: number, v: number): Vec3 {
  const k = [1, 2 / 3, 1 / 3];
  return k.map((ki) => {
    const p = Math.abs(fract(h + ki) * 6 - 3);
    return v * mix(1, clamp01(p - 1), s);
  }) as Vec3;
}

const step = (edge: number, x: number) => (x < edge ? 0 : 1);

/** Sam Hocevar's branchless rgb2hsv, line for line with the shader. */
export function rgb2hsv(c: Vec3): Vec3 {
  const K = [0, -1 / 3, 2 / 3, -1];
  const s1 = step(c[2], c[1]);
  const p = [mix(c[2], c[1], s1), mix(c[1], c[2], s1), mix(K[3], K[0], s1), mix(K[2], K[1], s1)];
  const s2 = step(p[0], c[0]);
  const q = [mix(p[0], c[0], s2), mix(p[1], p[1], s2), mix(p[3], p[2], s2), mix(c[0], p[0], s2)];
  const d = q[0] - Math.min(q[3], q[1]);
  const e = 1e-10;
  return [Math.abs(q[2] + (q[3] - q[1]) / (6 * d + e)), d / (q[0] + e), q[0]];
}

/** A zero-luma chroma vector for a hue in degrees: added to a colour, it tints without changing brightness. */
export function chroma(hDeg: number): Vec3 {
  const c = hsv2rgb(fract(hDeg / 360), 1, 1);
  const l = luma(c);
  return [c[0] - l, c[1] - l, c[2] - l];
}

export function hexToRgb(hex: string): Vec3 {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [1, 1, 1];
  const h = m[1].length === 3 ? m[1].replace(/./g, (x) => x + x) : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as Vec3;
}

export const rgbToHex = (c: Vec3) =>
  `#${c.map((x) => Math.round(clamp01(x) * 255).toString(16).padStart(2, "0")).join("")}`;

/** The 32-bit integer hash behind grain, mirrored by the GLSL uint version. Returns [-1, 1]. */
export function hash2(x: number, y: number): number {
  let h = (Math.imul(x | 0, 1597334677) >>> 0) + (Math.imul(y | 0, 381201580) >>> 0) + 0x9e3779b9;
  h >>>= 0;
  h = Math.imul(h ^ (h >>> 16), 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489917) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return (h / 4294967295) * 2 - 1;
}

export function vnoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}
