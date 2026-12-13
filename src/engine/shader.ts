// Generates one fragment shader for a recipe: the kernels in recipe order. Spatial ops read blurred neighbours
// run through the colour ops before them (`pre_i`), so every op sees the image as it is at its place in the stack.

import { GLSL_LIB, KERNELS } from "./kernels";
import { OPS, type Op, type OpSpec } from "./ops";

export const VERTEX = /* glsl */ `#version 300 es
in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;

export type Slot = { index: number; op: Op["op"]; uniforms: { name: string; type: string; key: string }[] };

const kind = (o: Op) => (OPS[o.op] as OpSpec).kind;

/** The ops that make it into the shader: enabled, not geometry (crop is applied by the frame mapping). */
/** the ops the shader runs: not geometry (the frame) and not content (generative layers, applied to the source) */
export const activeOps = (ops: Op[]) => ops.filter((o) => o.on && kind(o) !== "geometry" && kind(o) !== "content");

export const signature = (ops: Op[]) => activeOps(ops).map((o) => o.op).join(",");

export function buildFragment(ops: Op[]): { source: string; slots: Slot[] } {
  const active = activeOps(ops);
  const used = new Set(active.map((o) => o.op));
  const slots: Slot[] = active.map((o, index) => ({
    index,
    op: o.op,
    uniforms: KERNELS[o.op].args.map(([type, key]) => ({ name: `u${index}_${key}`, type, key })),
  }));
  const call = (s: Slot, extra: string) => {
    const args = s.uniforms.map((u) => u.name).join(", ");
    return `k_${s.op}(c${extra}${args ? `, ${args}` : ""})`;
  };
  const pres: string[] = [];
  const body: string[] = [];
  const colorSoFar: Slot[] = [];
  for (const s of slots) {
    const k = KERNELS[s.op];
    const kd = (OPS[s.op] as OpSpec).kind;
    if (kd === "spatial") {
      const pre = `pre${s.index}`;
      pres.push(`vec3 ${pre}(vec3 c) {\n${colorSoFar.map((cs) => `  c = clamp(${call(cs, "")}, 0.0, 1.0);`).join("\n")}\n  return c;\n}`);
      const sample = k.sample!.replace(/\$M/g, "sM").replace(/\$L/g, "sL").replace(/\$S/g, "sS").replace(/\{(\w+)\}/g, (_, key) => `u${s.index}_${key}`);
      body.push(`  c = clamp(${call(s, `, ${pre}(${sample})${k.position ? ", p" : ""}`)}, 0.0, 1.0);`);
    } else {
      body.push(`  c = clamp(${call(s, k.position ? ", p" : "")}, 0.0, 1.0);`);
      if (kd === "color") colorSoFar.push(s);
    }
  }
  const needsS = active.some((o) => o.op === "sharpen");
  const source = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler3D;
uniform sampler2D u_src;
uniform sampler2D u_orig;  // the photo before content edits (u_src when there are none)
uniform sampler2D u_blurM;
uniform sampler2D u_blurL;
uniform vec2 u_full;     // output size in pixels
uniform vec4 u_tile;     // x, y (top) offset of this tile in output pixels, tile height, unused
uniform vec4 u_rect;     // source rect (crop) in 0..1
uniform vec4 u_band;     // letterbox band in output 0..1
uniform float u_split;   // before/after wipe: output x below this shows the original
${slots.flatMap((s) => s.uniforms.map((u) => `uniform ${u.type} ${u.name};`)).join("\n")}
out vec4 o;
${GLSL_LIB}
${[...used].map((op) => KERNELS[op].glsl).join("\n")}
${pres.join("\n")}
void main() {
  vec2 pix = vec2(u_tile.x + gl_FragCoord.x, u_tile.y + (u_tile.z - gl_FragCoord.y));
  vec2 p = pix / u_full;
  vec2 ps = u_rect.xy + p * u_rect.zw;
  vec3 src = texture(u_src, ps).rgb;
  vec3 c = src;
  vec3 sM = texture(u_blurM, ps).rgb;
  vec3 sL = texture(u_blurL, ps).rgb;
  ${
    needsS
      ? `vec2 ts = 1.0 / vec2(textureSize(u_src, 0));
  vec3 sS = (texture(u_src, ps + vec2(ts.x, 0.0)).rgb + texture(u_src, ps - vec2(ts.x, 0.0)).rgb + texture(u_src, ps + vec2(0.0, ts.y)).rgb + texture(u_src, ps - vec2(0.0, ts.y)).rgb) * 0.25;`
      : "vec3 sS = src;"
  }
${body.join("\n")}
  if (p.x < u_band.x || p.x > u_band.z || p.y < u_band.y || p.y > u_band.w) c = vec3(0.02);
  if (pix.x < u_split * u_full.x) c = texture(u_orig, ps).rgb;
  o = vec4(c, 1.0);
}`;
  return { source, slots };
}
