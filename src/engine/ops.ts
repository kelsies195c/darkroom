// The image operations: names, parameters with sane ranges, and how each op's parameters become shader
// uniforms. This is the single source of truth for the guard, the system prompt, the GPU and the CPU reference.

import { chroma, clamp, hexToRgb, luma, type Vec3 } from "./color";
import { buildCurveTable, LUT_LOOKS, buildLut3d, type CurvePoint } from "./luts";

export type Wheel = { h: number; s: number; l?: number };

export type ParamSpec =
  | { kind: "num"; min: number; max: number; def: number }
  | { kind: "bool"; def: boolean }
  | { kind: "enum"; options: readonly string[]; def: string }
  | { kind: "color"; def: string }
  | { kind: "wheel"; def: Wheel }
  | { kind: "curve"; def: CurvePoint[] }
  | { kind: "text"; def: string; max: number };

/** color: a pure function of the pixel colour. spatial: reads blurred neighbours. position: depends on where the pixel is. geometry: changes the frame. content: changes what is in the photo (a generative layer under the look; never in the shader). */
export type OpKind = "color" | "spatial" | "position" | "geometry" | "content";

export type OpSpec = { kind: OpKind; doc: string; params: Record<string, ParamSpec> };

const num = (min: number, max: number, def: number): ParamSpec => ({ kind: "num", min, max, def });
const wheel = (h = 0, s = 0, l = 0): ParamSpec => ({ kind: "wheel", def: { h, s, l } });
const LINE: CurvePoint[] = [
  [0, 0],
  [1, 1],
];
export const HSL_BANDS = ["red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta"] as const;
const BAND_HUE: Record<string, number> = { red: 0, orange: 30, yellow: 58, green: 115, aqua: 180, blue: 225, purple: 270, magenta: 315 };
export const ASPECTS = ["original", "1:1", "4:5", "3:2", "16:9", "2.39:1"] as const;

export const OPS = {
  exposure: { kind: "color", doc: "Brightness in stops (linear light).", params: { ev: num(-3, 3, 0) } },
  contrast: { kind: "color", doc: "Contrast around mid grey; negative flattens.", params: { amount: num(-1, 1, 0) } },
  tone: {
    kind: "color",
    doc: "Lift or pull the shadows, highlights, blacks and whites separately.",
    params: { highlights: num(-1, 1, 0), shadows: num(-1, 1, 0), whites: num(-1, 1, 0), blacks: num(-1, 1, 0) },
  },
  wb: { kind: "color", doc: "White balance. temp > 0 warmer, < 0 cooler; tint > 0 magenta, < 0 green.", params: { temp: num(-100, 100, 0), tint: num(-100, 100, 0) } },
  color: { kind: "color", doc: "Vibrance (protects saturated colours and skin) and saturation.", params: { vibrance: num(-1, 1, 0), saturation: num(-1, 1, 0) } },
  hsl: {
    kind: "color",
    doc: "Shift one colour band: hue in degrees, saturation and luminance. Use one hsl op per band.",
    params: { band: { kind: "enum", options: HSL_BANDS, def: "orange" }, hue: num(-60, 60, 0), sat: num(-1, 1, 0), lum: num(-1, 1, 0) },
  },
  curve: {
    kind: "color",
    doc: "Tone curve: lists of [x, y] points in 0..1 for rgb (master) and optional r, g, b channels.",
    params: { rgb: { kind: "curve", def: LINE }, r: { kind: "curve", def: LINE }, g: { kind: "curve", def: LINE }, b: { kind: "curve", def: LINE } },
  },
  split: {
    kind: "color",
    doc: "Split toning: a wheel {h, s} for shadows and one for highlights; balance moves the split point.",
    params: { shadows: wheel(), highlights: wheel(), balance: num(-1, 1, 0) },
  },
  grade: {
    kind: "color",
    doc: "Colour wheels lift (shadows), gamma (mids), gain (highlights): each {h: 0-360, s: 0-1, l: -1..1}.",
    params: { lift: wheel(), gamma: wheel(), gain: wheel() },
  },
  fade: { kind: "color", doc: "Matte fade: lifted blacks, softer whites, a little less colour.", params: { amount: num(0, 1, 0) } },
  bw: {
    kind: "color",
    doc: "Black and white with a channel mixer (weights of red, green, blue; normalised).",
    params: { red: num(-1, 2, 0.3), green: num(-1, 2, 0.59), blue: num(-1, 2, 0.11) },
  },
  lut: { kind: "color", doc: `A generated 3D LUT look mixed in by amount. looks: ${Object.keys(LUT_LOOKS).join(", ")}.`, params: { look: { kind: "enum", options: Object.keys(LUT_LOOKS), def: "teal-orange" }, amount: num(0, 1, 1) } },
  clarity: { kind: "spatial", doc: "Midtone local contrast; negative softens (dreamy).", params: { amount: num(-1, 1, 0) } },
  sharpen: { kind: "spatial", doc: "Fine-detail sharpening.", params: { amount: num(0, 2, 0) } },
  halation: {
    kind: "spatial",
    doc: "Film halation: a warm red glow bleeding around bright areas.",
    params: { amount: num(0, 1, 0), radius: num(0, 1, 0.5), threshold: num(0, 1, 0.7), color: { kind: "color", def: "#ff3b1f" } },
  },
  bloom: { kind: "spatial", doc: "Soft white glow from highlights.", params: { amount: num(0, 1, 0), radius: num(0, 1, 0.5), threshold: num(0, 1, 0.6) } },
  blur: {
    kind: "spatial",
    doc: "Background blur outside a sharp centre region (x, y = centre in 0..1, size = radius, feather = falloff). shape radial (circle) or elliptical (follows the frame).",
    params: {
      amount: num(0, 1, 0),
      x: num(0, 1, 0.5),
      y: num(0, 1, 0.45),
      size: num(0, 1, 0.35),
      feather: num(0, 1, 0.5),
      shape: { kind: "enum", options: ["radial", "elliptical"], def: "elliptical" },
    },
  },
  vignette: {
    kind: "position",
    doc: "Darken (amount > 0) or brighten (< 0) the edges.",
    params: { amount: num(-1, 1, 0), size: num(0, 1, 0.5), softness: num(0, 1, 0.5), roundness: num(0, 1, 0.5) },
  },
  grain: {
    kind: "position",
    doc: "Film grain, strongest in the midtones. size in grain units (1 = fine 35mm), roughness mixes in a coarser layer.",
    params: { amount: num(0, 1, 0), size: num(0.5, 4, 1.2), roughness: num(0, 1, 0.5) },
  },
  leak: {
    kind: "position",
    doc: "Procedural light leak from one edge, screen-blended. angle in degrees picks the edge.",
    params: { amount: num(0, 1, 0), color: { kind: "color", def: "#ff6a2b" }, angle: num(0, 360, 20), spread: num(0, 1, 0.5) },
  },
  gen: {
    kind: "content",
    doc: 'A content edit UNDER the look: the photo itself changes, and every other op renders on top of the result. kind "remove" erases what mask names and fills it from its surroundings, on the user\'s device (prompt unused). kind "fill" repaints what mask names with an image model: prompt says what should be there, written for that area ("a warm sunset sky with soft orange clouds"). mask: what to edit in 1-3 plain words ("person", "sky", "power lines", "table"), "all" for the whole frame (comes back softer), or "selection" for what the user brushed. seed: another number gives another variation. strength 0..1: how much of the edit shows. At most 3 gen ops, before the look ops.',
    params: {
      kind: { kind: "enum", options: ["remove", "fill"], def: "remove" },
      mask: { kind: "text", def: "", max: 60 },
      prompt: { kind: "text", def: "", max: 300 },
      seed: num(1, 9999, 1),
      strength: num(0, 1, 1),
    },
  },
  crop: {
    kind: "geometry",
    doc: "Aspect crop (centred on x, y) or letterbox bars.",
    params: {
      aspect: { kind: "enum", options: ASPECTS, def: "original" },
      mode: { kind: "enum", options: ["crop", "letterbox"], def: "crop" },
      x: num(0, 1, 0.5),
      y: num(0, 1, 0.5),
    },
  },
} as const satisfies Record<string, OpSpec>;

export type OpName = keyof typeof OPS;
export const OP_NAMES = Object.keys(OPS) as OpName[];
export type ParamValue = number | boolean | string | Wheel | CurvePoint[];
export type Op = { op: OpName; on: boolean; params: Record<string, ParamValue> };

// ---------------------------------------------------------------------------------------------------------------
// Normalising: whatever the model (or a $state) wrote, turn it into a complete, in-range op, and say what was off.

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function normParam(spec: ParamSpec, v: unknown, where: string, problems: string[] | null): ParamValue {
  if (v === undefined || v === null) return spec.def;
  switch (spec.kind) {
    case "num": {
      const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
      if (!Number.isFinite(n)) {
        problems?.push(`${where}: expected a number, got ${JSON.stringify(v)}`);
        return spec.def;
      }
      if (n < spec.min - 1e-9 || n > spec.max + 1e-9) problems?.push(`${where}: ${n} is outside ${spec.min}..${spec.max}`);
      return clamp(n, spec.min, spec.max);
    }
    case "bool":
      if (typeof v === "boolean") return v;
      problems?.push(`${where}: expected true/false`);
      return spec.def;
    case "enum": {
      const s = String(v);
      if (spec.options.includes(s)) return s;
      const found = spec.options.find((o) => o.toLowerCase() === s.toLowerCase());
      if (found) return found;
      problems?.push(`${where}: "${s}" is not one of ${spec.options.join(", ")}`);
      return spec.def;
    }
    case "color":
      if (typeof v === "string" && /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim())) return v.trim().startsWith("#") ? v.trim() : `#${v.trim()}`;
      problems?.push(`${where}: expected a hex colour like "#ff6a2b"`);
      return spec.def;
    case "wheel": {
      if (!isObj(v)) {
        problems?.push(`${where}: expected a wheel {h, s, l}`);
        return spec.def;
      }
      const h = Number(v.h ?? spec.def.h);
      const s = Number(v.s ?? spec.def.s);
      const l = Number(v.l ?? spec.def.l ?? 0);
      if (![h, s, l].every(Number.isFinite)) {
        problems?.push(`${where}: wheel fields must be numbers`);
        return spec.def;
      }
      if (s < 0 || s > 1 || l < -1 || l > 1) problems?.push(`${where}: wheel s is 0..1 and l is -1..1`);
      return { h: ((h % 360) + 360) % 360, s: clamp(s, 0, 1), l: clamp(l, -1, 1) };
    }
    case "text": {
      if (typeof v !== "string" && typeof v !== "number") {
        problems?.push(`${where}: expected text`);
        return spec.def;
      }
      return String(v).replace(/\s+/g, " ").trim().slice(0, spec.max);
    }
    case "curve": {
      const pts = Array.isArray(v) ? v : null;
      const ok = pts?.filter((p): p is [number, number] => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])));
      if (!ok || ok.length < 2) {
        problems?.push(`${where}: a curve is a list of at least two [x, y] points`);
        return spec.def;
      }
      return ok.map(([x, y]) => [clamp(Number(x), 0, 1), clamp(Number(y), 0, 1)] as CurvePoint).sort((a, b) => a[0] - b[0]).slice(0, 16);
    }
  }
}

export const MAX_OPS = 24;

/** One raw op (`{op: "grain", amount: 0.3}` or `{op, params: {...}}`) to a complete Op, or null if unknown. */
export function normalizeOp(raw: unknown, i: number, problems: string[] | null = null): Op | null {
  if (!isObj(raw)) {
    problems?.push(`recipe[${i}]: expected an object like {op: "exposure", ev: 0.5}`);
    return null;
  }
  const name = String(raw.op ?? "");
  if (!(name in OPS)) {
    problems?.push(`recipe[${i}]: unknown op "${name}". Ops: ${OP_NAMES.join(", ")}`);
    return null;
  }
  const spec = OPS[name as OpName] as OpSpec;
  const src: Record<string, unknown> = isObj(raw.params) ? { ...raw, ...raw.params } : raw;
  const params: Record<string, ParamValue> = {};
  for (const [k, ps] of Object.entries(spec.params)) params[k] = normParam(ps, src[k], `${name}.${k}`, problems);
  for (const k of Object.keys(src)) if (k !== "op" && k !== "on" && k !== "params" && !(k in spec.params)) problems?.push(`${name}: unknown parameter "${k}" (has ${Object.keys(spec.params).join(", ")})`);
  const on = src.on === undefined || src.on === null ? true : src.on !== false;
  if (name === "gen") {
    if (!params.mask) problems?.push(`gen: say what to edit in mask ("person", "sky", "all" or "selection")`);
    if (params.kind === "fill" && !params.prompt) problems?.push(`gen: a fill needs a prompt saying what should be there`);
  }
  return { op: name as OpName, on, params };
}

export function normalizeRecipe(raw: unknown, problems: string[] | null = null): Op[] {
  if (!Array.isArray(raw)) {
    if (raw !== undefined && raw !== null) problems?.push("recipe: expected a list of ops");
    return [];
  }
  if (raw.length > MAX_OPS) problems?.push(`recipe: at most ${MAX_OPS} ops`);
  return raw
    .slice(0, MAX_OPS)
    .map((r, i) => normalizeOp(r, i, problems))
    .filter((x): x is Op => !!x);
}

/** A recipe as plain data again (only non-default params), for presets and the program. */
export function recipeToJSON(ops: Op[]): Record<string, unknown>[] {
  return ops.map((o) => {
    const spec = OPS[o.op] as OpSpec;
    const out: Record<string, unknown> = { op: o.op };
    if (!o.on) out.on = false;
    for (const [k, v] of Object.entries(o.params)) if (JSON.stringify(v) !== JSON.stringify(spec.params[k].def)) out[k] = v;
    return out;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Packing: op params -> the numbers the kernels read. Both the shader and the CPU reference consume this.

export type Packed = {
  f: Record<string, number | Vec3>;
  curve?: Uint8Array; // 256 x RGBA
  lut?: { size: number; data: Uint8Array }; // size^3 x RGBA
};

const wheelVec = (w: Wheel, chromaScale: number, lumScale: number): Vec3 => {
  const c = chroma(w.h);
  const l = (w.l ?? 0) * lumScale;
  return [c[0] * w.s * chromaScale + l, c[1] * w.s * chromaScale + l, c[2] * w.s * chromaScale + l];
};

export type FrameInfo = { aspect: number; longEdge: number };

export function pack(o: Op, frame: FrameInfo): Packed {
  const p = o.params as Record<string, never>;
  const n = (k: string) => p[k] as unknown as number;
  switch (o.op) {
    case "exposure":
      return { f: { mul: Math.pow(2, n("ev")) } };
    case "contrast":
      return { f: { k: 1 + n("amount") } };
    case "tone":
      return { f: { tone: [n("shadows") * 0.3, n("highlights") * 0.3, 0] as Vec3, ends: [n("blacks") * 0.15, n("whites") * 0.15, 0] as Vec3 } };
    case "wb": {
      const t = n("temp") / 100;
      const g = n("tint") / 100;
      const m: Vec3 = [1 + 0.45 * t, 1 - 0.25 * g, 1 - 0.45 * t];
      const l = luma(m);
      return { f: { mul: [m[0] / l, m[1] / l, m[2] / l] } };
    }
    case "color":
      return { f: { sat: 1 + n("saturation"), vib: n("vibrance") } };
    case "hsl":
      return { f: { center: BAND_HUE[p.band as string] / 360, shift: n("hue") / 360, sat: n("sat"), lum: n("lum") } };
    case "curve":
      return { f: {}, curve: buildCurveTable(p.rgb, p.r, p.g, p.b) };
    case "split":
      return { f: { sh: wheelVec(p.shadows, 0.6, 0), hi: wheelVec(p.highlights, 0.6, 0), bal: n("balance") * 0.25 } };
    case "grade":
      return { f: { lift: wheelVec(p.lift, 0.4, 0.2), gamma: wheelVec(p.gamma, 0.5, 0.5), gain: wheelVec(p.gain, 0.5, 0.5) } };
    case "fade":
      return { f: { amount: n("amount") } };
    case "bw": {
      const w: Vec3 = [n("red"), n("green"), n("blue")];
      let s = w[0] + w[1] + w[2];
      if (Math.abs(s) < 0.05) s = s < 0 ? -0.05 : 0.05;
      return { f: { w: [w[0] / s, w[1] / s, w[2] / s] } };
    }
    case "lut":
      return { f: { amount: n("amount") }, lut: buildLut3d(p.look as string) };
    case "clarity":
      return { f: { amount: n("amount") } };
    case "sharpen":
      return { f: { amount: n("amount") } };
    case "halation":
      return { f: { amount: n("amount"), radius: n("radius"), thr: Math.min(n("threshold"), 0.98), color: hexToRgb(p.color) } };
    case "bloom":
      return { f: { amount: n("amount"), radius: n("radius"), thr: Math.min(n("threshold"), 0.98) } };
    case "blur": {
      const r0 = n("size") * 0.7;
      return {
        f: {
          amount: n("amount"),
          center: [n("x"), n("y"), 0] as Vec3,
          // radial = a circle in pixels, elliptical = an ellipse that follows the frame
          ax: p.shape === "radial" ? frame.aspect : 1,
          r0,
          r1: r0 + 0.05 + n("feather") * 0.6,
          mixL: clamp(n("amount") * 1.4 - 0.4, 0, 1),
        },
      };
    }
    case "vignette": {
      const r0 = 0.4 + n("size") * 0.8;
      return { f: { amount: n("amount"), ax: 1 + (frame.aspect - 1) * n("roundness"), r0, r1: r0 + 0.1 + n("softness") * 1.1 } };
    }
    case "grain":
      return { f: { amount: n("amount"), cell: Math.max(0.75, (n("size") * frame.longEdge) / 1800), rough: n("roughness") } };
    case "leak": {
      const a = (n("angle") * Math.PI) / 180;
      const b = a + 0.6;
      return {
        f: {
          amount: n("amount"),
          color: hexToRgb(p.color),
          c1: [0.5 + 0.75 * Math.cos(a), 0.5 + 0.75 * Math.sin(a), 0] as Vec3,
          c2: [0.5 + 0.68 * Math.cos(b), 0.5 + 0.68 * Math.sin(b), 0] as Vec3,
          r: 0.25 + n("spread") * 0.55,
        },
      };
    }
    case "crop":
    case "gen":
      return { f: {} };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Geometry: the crop op decides the output frame. The last enabled crop wins.

export type Geometry = {
  /** output size in pixels for a source of srcW x srcH */
  outW: number;
  outH: number;
  /** source rect in 0..1 (x, y top-left, w, h) */
  rect: [number, number, number, number];
  /** letterbox: output-space band [top, bottom] in 0..1 that shows the image; outside is bars */
  band: [number, number, number, number];
};

export const aspectValue = (a: string): number | null => {
  if (a === "original") return null;
  const [w, h] = a.split(":").map(Number);
  return w / h;
};

export function geometry(ops: Op[], srcW: number, srcH: number): Geometry {
  const crop = [...ops].reverse().find((o) => o.op === "crop" && o.on);
  const full: Geometry = { outW: srcW, outH: srcH, rect: [0, 0, 1, 1], band: [0, 0, 1, 1] };
  if (!crop) return full;
  const target = aspectValue(String(crop.params.aspect));
  if (!target) return full;
  const src = srcW / srcH;
  if (crop.params.mode === "letterbox") {
    // bars: keep the frame, cover what falls outside the target aspect
    if (target >= src) {
      const h = src / target;
      return { ...full, band: [0, (1 - h) / 2, 1, (1 + h) / 2] };
    }
    const w = target / src;
    return { ...full, band: [(1 - w) / 2, 0, (1 + w) / 2, 1] };
  }
  const cx = Number(crop.params.x);
  const cy = Number(crop.params.y);
  if (target >= src) {
    const h = src / target;
    const y = clamp(cy - h / 2, 0, 1 - h);
    return { outW: srcW, outH: Math.max(1, Math.round(srcH * h)), rect: [0, y, 1, h], band: [0, 0, 1, 1] };
  }
  const w = target / src;
  const x = clamp(cx - w / 2, 0, 1 - w);
  return { outW: Math.max(1, Math.round(srcW * w)), outH: srcH, rect: [x, 0, w, 1], band: [0, 0, 1, 1] };
}
