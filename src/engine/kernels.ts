// Every op as a GLSL function and its CPU twin, side by side. The shader generator stitches the GLSL together in
// recipe order; cpu.ts runs the TypeScript versions. tests/shader.test.ts checks one against the other.

import { clamp01, hsv2rgb, luma, mix, rgb2hsv, smoothstep, toLin, toSrgb, fract, vnoise, type Vec3 } from "./color";
import type { OpName, Packed } from "./ops";

type U = Packed["f"];
export type SampleCtx = { M: Vec3; L: Vec3; S: Vec3 };
export type CpuCtx = { p: [number, number]; pix: [number, number]; full: [number, number]; curve?: Uint8Array; lut?: { size: number; data: Uint8Array } };

export type Kernel = {
  /** uniform args after the colour, in order: [glsl type, packed key] */
  args: [string, string][];
  /** `vec3 k_<op>(vec3 c, ...)`; spatial kernels get `vec3 b` second, position kernels `vec2 p` second */
  glsl: string;
  /** spatial: the raw neighbourhood value. $M / $L = the two blur levels, $S = 4-neighbour average, {key} = a uniform */
  sample?: string;
  cpuSample?: (s: SampleCtx, u: U) => Vec3;
  position?: boolean;
  cpu: (c: Vec3, u: U, x: CpuCtx, b: Vec3) => Vec3;
};

const v = (u: U, k: string) => u[k] as Vec3;
const f = (u: U, k: string) => u[k] as number;
const map3 = (c: Vec3, fn: (x: number, i: number) => number) => [fn(c[0], 0), fn(c[1], 1), fn(c[2], 2)] as Vec3;
const mix3 = (a: Vec3, b: Vec3, t: number) => map3(a, (x, i) => mix(x, b[i], t));
const screen = (c: Vec3, g: Vec3) => map3(c, (x, i) => 1 - (1 - x) * (1 - clamp01(g[i])));
const dist = (a: [number, number], b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export const GLSL_LIB = /* glsl */ `
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 toLin3(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c)); }
vec3 toSrgb3(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c)); }
vec3 hsv2rgb(float h, float s, float v) {
  vec3 p = abs(fract(vec3(h) + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return v * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), s);
}
vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  float e = 1.0e-10;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}
float hash2(int x, int y) {
  uint h = uint(x) * 1597334677u + uint(y) * 381201580u + 0x9e3779b9u;
  h = (h ^ (h >> 16u)) * 2246822519u;
  h = (h ^ (h >> 13u)) * 3266489917u;
  h = h ^ (h >> 16u);
  return float(h) / 4294967295.0 * 2.0 - 1.0;
}
float vnoise(vec2 q) {
  vec2 i = floor(q);
  vec2 f = q - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  int x = int(i.x), y = int(i.y);
  return mix(mix(hash2(x, y), hash2(x + 1, y), u.x), mix(hash2(x, y + 1), hash2(x + 1, y + 1), u.x), u.y);
}
vec3 screen(vec3 c, vec3 g) { return 1.0 - (1.0 - c) * (1.0 - clamp(g, 0.0, 1.0)); }
`;

export const KERNELS: Record<OpName, Kernel> = {
  exposure: {
    args: [["float", "mul"]],
    glsl: `vec3 k_exposure(vec3 c, float mul) { return toSrgb3(toLin3(c) * mul); }`,
    cpu: (c, u) => map3(c, (x) => toSrgb(toLin(x) * f(u, "mul"))),
  },
  contrast: {
    args: [["float", "k"]],
    glsl: `vec3 k_contrast(vec3 c, float k) { return (c - 0.5) * k + 0.5; }`,
    cpu: (c, u) => map3(c, (x) => (x - 0.5) * f(u, "k") + 0.5),
  },
  tone: {
    args: [
      ["vec3", "tone"],
      ["vec3", "ends"],
    ],
    glsl: `vec3 k_tone(vec3 c, vec3 tone, vec3 ends) {
  float l = luma(c);
  float d = tone.x * (1.0 - smoothstep(0.0, 0.6, l)) + tone.y * smoothstep(0.4, 1.0, l)
          + ends.x * (1.0 - smoothstep(0.0, 0.25, l)) + ends.y * smoothstep(0.75, 1.0, l);
  return c + d;
}`,
    cpu: (c, u) => {
      const l = luma(c);
      const t = v(u, "tone");
      const e = v(u, "ends");
      const d = t[0] * (1 - smoothstep(0, 0.6, l)) + t[1] * smoothstep(0.4, 1, l) + e[0] * (1 - smoothstep(0, 0.25, l)) + e[1] * smoothstep(0.75, 1, l);
      return map3(c, (x) => x + d);
    },
  },
  wb: {
    args: [["vec3", "mul"]],
    glsl: `vec3 k_wb(vec3 c, vec3 mul) { return toSrgb3(toLin3(c) * mul); }`,
    cpu: (c, u) => map3(c, (x, i) => toSrgb(toLin(x) * v(u, "mul")[i])),
  },
  color: {
    args: [
      ["float", "sat"],
      ["float", "vib"],
    ],
    glsl: `vec3 k_color(vec3 c, float sat, float vib) {
  float l = luma(c);
  float s = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  return mix(vec3(l), c, sat * (1.0 + vib * (1.0 - s)));
}`,
    cpu: (c, u) => {
      const l = luma(c);
      const s = Math.max(...c) - Math.min(...c);
      const t = f(u, "sat") * (1 + f(u, "vib") * (1 - s));
      return map3(c, (x) => mix(l, x, t));
    },
  },
  hsl: {
    args: [
      ["float", "center"],
      ["float", "shift"],
      ["float", "sat"],
      ["float", "lum"],
    ],
    glsl: `vec3 k_hsl(vec3 c, float center, float shift, float sat, float lum) {
  vec3 h = rgb2hsv(c);
  float d = abs(fract(h.x - center + 0.5) - 0.5);
  float w = clamp(1.0 - d / 0.1, 0.0, 1.0);
  w = w * w * (3.0 - 2.0 * w) * smoothstep(0.0, 0.15, h.y);
  return hsv2rgb(fract(h.x + shift * w), clamp(h.y * (1.0 + sat * w), 0.0, 1.0), clamp(h.z * (1.0 + lum * w * 0.6), 0.0, 1.0));
}`,
    cpu: (c, u) => {
      const h = rgb2hsv(c);
      const d = Math.abs(fract(h[0] - f(u, "center") + 0.5) - 0.5);
      let w = clamp01(1 - d / 0.1);
      w = w * w * (3 - 2 * w) * smoothstep(0, 0.15, h[1]);
      return hsv2rgb(fract(h[0] + f(u, "shift") * w), clamp01(h[1] * (1 + f(u, "sat") * w)), clamp01(h[2] * (1 + f(u, "lum") * w * 0.6)));
    },
  },
  curve: {
    args: [["sampler2D", "curve"]],
    glsl: `vec3 k_curve(vec3 c, sampler2D t) {
  vec3 x = clamp(c, 0.0, 1.0) * 255.0;
  vec3 i0 = floor(x);
  vec3 fr = x - i0;
  ivec3 a = ivec3(i0);
  ivec3 b = min(a + 1, ivec3(255));
  return vec3(
    mix(texelFetch(t, ivec2(a.r, 0), 0).r, texelFetch(t, ivec2(b.r, 0), 0).r, fr.r),
    mix(texelFetch(t, ivec2(a.g, 0), 0).g, texelFetch(t, ivec2(b.g, 0), 0).g, fr.g),
    mix(texelFetch(t, ivec2(a.b, 0), 0).b, texelFetch(t, ivec2(b.b, 0), 0).b, fr.b));
}`,
    cpu: (c, _u, x) =>
      map3(c, (val, ch) => {
        const t = x.curve!;
        const xx = clamp01(val) * 255;
        const i0 = Math.floor(xx);
        const i1 = Math.min(i0 + 1, 255);
        return mix(t[i0 * 4 + ch] / 255, t[i1 * 4 + ch] / 255, xx - i0);
      }),
  },
  split: {
    args: [
      ["vec3", "sh"],
      ["vec3", "hi"],
      ["float", "bal"],
    ],
    glsl: `vec3 k_split(vec3 c, vec3 sh, vec3 hi, float bal) {
  float t = clamp(luma(c) - bal, 0.0, 1.0);
  return c + sh * (1.0 - t) * (1.0 - t) + hi * t * t;
}`,
    cpu: (c, u) => {
      const t = clamp01(luma(c) - f(u, "bal"));
      const sh = v(u, "sh");
      const hi = v(u, "hi");
      return map3(c, (x, i) => x + sh[i] * (1 - t) * (1 - t) + hi[i] * t * t);
    },
  },
  grade: {
    args: [
      ["vec3", "lift"],
      ["vec3", "gamma"],
      ["vec3", "gain"],
    ],
    glsl: `vec3 k_grade(vec3 c, vec3 lift, vec3 gamma, vec3 gain) {
  c = c + lift * (1.0 - c);
  c = clamp(c * (1.0 + gain), 0.0, 1.0);
  return pow(c, 1.0 / max(1.0 + gamma, vec3(0.1)));
}`,
    cpu: (c, u) =>
      map3(c, (x, i) => {
        let y = x + v(u, "lift")[i] * (1 - x);
        y = clamp01(y * (1 + v(u, "gain")[i]));
        return Math.pow(y, 1 / Math.max(1 + v(u, "gamma")[i], 0.1));
      }),
  },
  fade: {
    args: [["float", "amount"]],
    glsl: `vec3 k_fade(vec3 c, float a) {
  c = a * 0.13 + c * (1.0 - a * 0.23);
  return mix(c, vec3(luma(c)), a * 0.15);
}`,
    cpu: (c, u) => {
      const a = f(u, "amount");
      const d = map3(c, (x) => a * 0.13 + x * (1 - a * 0.23));
      const l = luma(d);
      return map3(d, (x) => mix(x, l, a * 0.15));
    },
  },
  bw: {
    args: [["vec3", "w"]],
    glsl: `vec3 k_bw(vec3 c, vec3 w) { return vec3(dot(c, w)); }`,
    cpu: (c, u) => {
      const w = v(u, "w");
      const l = c[0] * w[0] + c[1] * w[1] + c[2] * w[2];
      return [l, l, l];
    },
  },
  lut: {
    args: [
      ["sampler3D", "lut"],
      ["float", "amount"],
    ],
    glsl: `vec3 k_lut(vec3 c, highp sampler3D t, float amount) {
  vec3 x = clamp(c, 0.0, 1.0) * 32.0;
  vec3 i0 = floor(x);
  vec3 fr = x - i0;
  ivec3 a = ivec3(i0);
  ivec3 b = min(a + 1, ivec3(32));
  vec3 c00 = mix(texelFetch(t, ivec3(a.x, a.y, a.z), 0).rgb, texelFetch(t, ivec3(b.x, a.y, a.z), 0).rgb, fr.x);
  vec3 c10 = mix(texelFetch(t, ivec3(a.x, b.y, a.z), 0).rgb, texelFetch(t, ivec3(b.x, b.y, a.z), 0).rgb, fr.x);
  vec3 c01 = mix(texelFetch(t, ivec3(a.x, a.y, b.z), 0).rgb, texelFetch(t, ivec3(b.x, a.y, b.z), 0).rgb, fr.x);
  vec3 c11 = mix(texelFetch(t, ivec3(a.x, b.y, b.z), 0).rgb, texelFetch(t, ivec3(b.x, b.y, b.z), 0).rgb, fr.x);
  return mix(c, mix(mix(c00, c10, fr.y), mix(c01, c11, fr.y), fr.z), amount);
}`,
    cpu: (c, u, x) => {
      const { size, data } = x.lut!;
      const n = size - 1;
      const q = map3(c, (val) => clamp01(val) * n);
      const a = q.map(Math.floor);
      const b = a.map((i) => Math.min(i + 1, n));
      const fr = q.map((val, i) => val - a[i]);
      const at = (r: number, g: number, bb: number, ch: number) => data[((bb * size + g) * size + r) * 4 + ch] / 255;
      const out = [0, 1, 2].map((ch) => {
        const c00 = mix(at(a[0], a[1], a[2], ch), at(b[0], a[1], a[2], ch), fr[0]);
        const c10 = mix(at(a[0], b[1], a[2], ch), at(b[0], b[1], a[2], ch), fr[0]);
        const c01 = mix(at(a[0], a[1], b[2], ch), at(b[0], a[1], b[2], ch), fr[0]);
        const c11 = mix(at(a[0], b[1], b[2], ch), at(b[0], b[1], b[2], ch), fr[0]);
        return mix(mix(c00, c10, fr[1]), mix(c01, c11, fr[1]), fr[2]);
      }) as Vec3;
      return mix3(c, out, f(u, "amount"));
    },
  },
  clarity: {
    args: [["float", "amount"]],
    sample: "$M",
    cpuSample: (s) => s.M,
    glsl: `vec3 k_clarity(vec3 c, vec3 b, float amount) {
  float l = luma(c);
  float w = 1.0 - (2.0 * l - 1.0) * (2.0 * l - 1.0);
  return c + (c - b) * amount * w * 1.5;
}`,
    cpu: (c, u, _x, b) => {
      const l = luma(c);
      const w = 1 - (2 * l - 1) * (2 * l - 1);
      return map3(c, (val, i) => val + (val - b[i]) * f(u, "amount") * w * 1.5);
    },
  },
  sharpen: {
    args: [["float", "amount"]],
    sample: "$S",
    cpuSample: (s) => s.S,
    glsl: `vec3 k_sharpen(vec3 c, vec3 b, float amount) { return c + (c - b) * amount * 0.6; }`,
    cpu: (c, u, _x, b) => map3(c, (val, i) => val + (val - b[i]) * f(u, "amount") * 0.6),
  },
  halation: {
    args: [
      ["float", "amount"],
      ["float", "radius"],
      ["float", "thr"],
      ["vec3", "color"],
    ],
    sample: "mix($M, $L, {radius})",
    cpuSample: (s, u) => mix3(s.M, s.L, f(u, "radius")),
    glsl: `vec3 k_halation(vec3 c, vec3 b, float amount, float radius, float thr, vec3 color) {
  float m = smoothstep(thr, 1.0, luma(b));
  return screen(c, color * m * amount);
}`,
    cpu: (c, u, _x, b) => {
      const m = smoothstep(f(u, "thr"), 1, luma(b));
      return screen(c, map3(v(u, "color"), (x) => x * m * f(u, "amount")));
    },
  },
  bloom: {
    args: [
      ["float", "amount"],
      ["float", "radius"],
      ["float", "thr"],
    ],
    sample: "mix($M, $L, {radius})",
    cpuSample: (s, u) => mix3(s.M, s.L, f(u, "radius")),
    glsl: `vec3 k_bloom(vec3 c, vec3 b, float amount, float radius, float thr) {
  float m = smoothstep(thr, 1.0, luma(b));
  return screen(c, b * m * amount);
}`,
    cpu: (c, u, _x, b) => {
      const m = smoothstep(f(u, "thr"), 1, luma(b));
      return screen(c, map3(b, (x) => x * m * f(u, "amount")));
    },
  },
  blur: {
    args: [
      ["float", "amount"],
      ["vec3", "center"],
      ["float", "ax"],
      ["float", "r0"],
      ["float", "r1"],
      ["float", "mixL"],
    ],
    sample: "mix($M, $L, {mixL})",
    cpuSample: (s, u) => mix3(s.M, s.L, f(u, "mixL")),
    position: true,
    glsl: `vec3 k_blur(vec3 c, vec3 b, vec2 p, float amount, vec3 center, float ax, float r0, float r1, float mixL) {
  vec2 q = p - center.xy;
  q.x *= ax;
  float m = smoothstep(r0, r1, length(q));
  return mix(c, b, m * clamp(amount * 2.0, 0.0, 1.0));
}`,
    cpu: (c, u, x, b) => {
      const ctr = v(u, "center");
      const q = [(x.p[0] - ctr[0]) * f(u, "ax"), x.p[1] - ctr[1]];
      const m = smoothstep(f(u, "r0"), f(u, "r1"), Math.hypot(q[0], q[1]));
      return mix3(c, b, m * clamp01(f(u, "amount") * 2));
    },
  },
  vignette: {
    args: [
      ["float", "amount"],
      ["float", "ax"],
      ["float", "r0"],
      ["float", "r1"],
    ],
    position: true,
    glsl: `vec3 k_vignette(vec3 c, vec2 p, float amount, float ax, float r0, float r1) {
  vec2 q = (p - 0.5) * 2.0;
  q.x *= ax;
  float m = smoothstep(r0, r1, length(q) * 1.41421356 / sqrt(ax * ax + 1.0));
  return amount >= 0.0 ? c * (1.0 - amount * m) : c + (1.0 - c) * (-amount) * m;
}`,
    cpu: (c, u, x) => {
      const ax = f(u, "ax");
      const q = [(x.p[0] - 0.5) * 2 * ax, (x.p[1] - 0.5) * 2];
      const m = smoothstep(f(u, "r0"), f(u, "r1"), (Math.hypot(q[0], q[1]) * 1.41421356) / Math.sqrt(ax * ax + 1));
      const a = f(u, "amount");
      return a >= 0 ? map3(c, (val) => val * (1 - a * m)) : map3(c, (val) => val + (1 - val) * -a * m);
    },
  },
  grain: {
    args: [
      ["float", "amount"],
      ["float", "cell"],
      ["float", "rough"],
    ],
    position: true,
    glsl: `vec3 k_grain(vec3 c, vec2 p, float amount, float cell, float rough) {
  vec2 q = p * u_full / cell;
  float g = vnoise(q) * (1.0 - 0.5 * rough) + vnoise(q * 2.03 + 31.7) * 0.6 * rough;
  float l = luma(c);
  float k = 2.0 * l - 1.0;
  return c + g * amount * 0.22 * (0.25 + 0.75 * (1.0 - k * k));
}`,
    cpu: (c, u, x) => {
      const cell = f(u, "cell");
      const qx = (x.p[0] * x.full[0]) / cell;
      const qy = (x.p[1] * x.full[1]) / cell;
      const r = f(u, "rough");
      const g = vnoise(qx, qy) * (1 - 0.5 * r) + vnoise(qx * 2.03 + 31.7, qy * 2.03 + 31.7) * 0.6 * r;
      const k = 2 * luma(c) - 1;
      return map3(c, (val) => val + g * f(u, "amount") * 0.22 * (0.25 + 0.75 * (1 - k * k)));
    },
  },
  leak: {
    args: [
      ["float", "amount"],
      ["vec3", "color"],
      ["vec3", "c1"],
      ["vec3", "c2"],
      ["float", "r"],
    ],
    position: true,
    glsl: `vec3 k_leak(vec3 c, vec2 p, float amount, vec3 color, vec3 c1, vec3 c2, float r) {
  float d1 = distance(p, c1.xy);
  float d2 = distance(p, c2.xy);
  float i = exp(-(d1 * d1) / (r * r)) + 0.6 * exp(-(d2 * d2) / (r * r * 0.49));
  return screen(c, color * i * amount);
}`,
    cpu: (c, u, x) => {
      const r = f(u, "r");
      const d1 = dist(x.p, v(u, "c1"));
      const d2 = dist(x.p, v(u, "c2"));
      const i = Math.exp(-(d1 * d1) / (r * r)) + 0.6 * Math.exp(-(d2 * d2) / (r * r * 0.49));
      return screen(c, map3(v(u, "color"), (val) => val * i * f(u, "amount")));
    },
  },
  crop: {
    args: [],
    glsl: "",
    cpu: (c) => c,
  },
  // generative layers change the source, not the pixel pipeline
  gen: {
    args: [],
    glsl: "",
    cpu: (c) => c,
  },
};
