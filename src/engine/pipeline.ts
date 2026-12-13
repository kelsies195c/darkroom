// The WebGL2 pipeline: one source texture, two low-res blur levels, and one generated shader per recipe shape.
// Used for the live preview (a visible canvas), the stats readback, and the full-resolution export
// (an OffscreenCanvas, rendered in tiles).

import { BLUR_EDGE, SIGMA_L, SIGMA_M, gaussian, MAX_TAPS, type Img } from "./cpu";
import { geometry, pack, type Op } from "./ops";
import { activeOps, buildFragment, signature, VERTEX, type Slot } from "./shader";

type Tex = { tex: WebGLTexture; w: number; h: number };
type Prog = { prog: WebGLProgram; slots: Slot[]; loc: Map<string, WebGLUniformLocation | null> };

export type RenderOptions = {
  /** output size; defaults to the cropped source size */
  width?: number;
  height?: number;
  /** before/after wipe position, 0 = all after */
  split?: number;
  /** render into the offscreen framebuffer (for readPixels) instead of the canvas */
  offscreen?: boolean;
  /** a sub-rect of the output, in output pixels (tiling) */
  tile?: { x: number; y: number; w: number; h: number };
};

const PASS_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_size;
out vec4 o;
void main() { o = vec4(texture(u_tex, gl_FragCoord.xy / u_size).rgb, 1.0); }`;

const GAUSS_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform ivec2 u_dir;
uniform int u_n;
uniform float u_w[${MAX_TAPS}];
out vec4 o;
void main() {
  ivec2 size = textureSize(u_tex, 0);
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec3 acc = texelFetch(u_tex, at, 0).rgb * u_w[0];
  for (int k = 1; k < ${MAX_TAPS}; k++) {
    if (k >= u_n) break;
    acc += texelFetch(u_tex, clamp(at + u_dir * k, ivec2(0), size - 1), 0).rgb * u_w[k];
    acc += texelFetch(u_tex, clamp(at - u_dir * k, ivec2(0), size - 1), 0).rgb * u_w[k];
  }
  o = vec4(acc, 1.0);
}`;

export class Pipeline {
  readonly gl: WebGL2RenderingContext;
  readonly maxTexture: number;
  private programs = new Map<string, Prog>();
  private pass: WebGLProgram;
  private gauss: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private buf: WebGLBuffer;
  private src: Tex | null = null;
  /** the photo before content edits, kept while an edited source is shown (the before/after wipe shows it) */
  private orig: Tex | null = null;
  private blurM: Tex | null = null;
  private blurL: Tex | null = null;
  private fbo: WebGLFramebuffer;
  private target: Tex | null = null;
  private opTex = new Map<string, { tex: WebGLTexture; data: Uint8Array }>();
  private floatTargets: boolean;

  constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = canvas.getContext("webgl2", { premultipliedAlpha: false, antialias: false, alpha: false, preserveDrawingBuffer: true }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error("WebGL2 is not available in this browser.");
    this.gl = gl;
    this.maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    this.floatTargets = !!gl.getExtension("EXT_color_buffer_float");
    this.pass = this.link(PASS_FS);
    this.gauss = this.link(GAUSS_FS);
    this.vao = gl.createVertexArray()!;
    this.buf = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.fbo = gl.createFramebuffer()!;
  }

  get sourceSize() {
    return this.src ? { w: this.src.w, h: this.src.h } : null;
  }

  private compile(type: number, source: string) {
    const gl = this.gl;
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, source);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error(`Shader compile failed: ${log}`);
    }
    return sh;
  }

  private link(fs: string) {
    const gl = this.gl;
    const prog = gl.createProgram()!;
    const v = this.compile(gl.VERTEX_SHADER, VERTEX);
    const f = this.compile(gl.FRAGMENT_SHADER, fs);
    gl.attachShader(prog, v);
    gl.attachShader(prog, f);
    gl.bindAttribLocation(prog, 0, "a_pos");
    gl.linkProgram(prog);
    gl.deleteShader(v);
    gl.deleteShader(f);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Program link failed: ${gl.getProgramInfoLog(prog)}`);
    return prog;
  }

  private newTex(w: number, h: number, internal: number, format: number, type: number, data: ArrayBufferView | null, filter: number = this.gl.LINEAR): Tex {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { tex, w, h };
  }

  private drop(t: Tex | null) {
    if (t) this.gl.deleteTexture(t.tex);
  }

  /** A new photo: frees the old textures first (GPU memory is released on every photo change). */
  setSource(img: TexImageSource | Img, width?: number, height?: number) {
    const gl = this.gl;
    this.releaseImage();
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    let tex: Tex;
    if ("data" in img && "w" in img) {
      tex = this.newTex(img.w, img.h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img.data, gl.LINEAR_MIPMAP_LINEAR);
    } else {
      const w = width ?? (img as { width: number }).width;
      const h = height ?? (img as { height: number }).height;
      tex = this.newTex(w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null, gl.LINEAR_MIPMAP_LINEAR);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, img as TexImageSource);
    }
    gl.generateMipmap(gl.TEXTURE_2D);
    this.src = tex;
    this.computeBlurs();
  }

  /** Show the photo with its content edits (null: back to the photo as opened). The wipe's "before" stays the photo. */
  setEdited(img: Img | null) {
    if (!img) {
      if (!this.orig) return;
      this.drop(this.src);
      this.src = this.orig;
      this.orig = null;
      this.computeBlurs();
      return;
    }
    const orig = this.orig ?? this.src;
    if (this.orig) this.drop(this.src);
    this.src = null;
    this.orig = null;
    const gl = this.gl;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.src = this.newTex(img.w, img.h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img.data, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.orig = orig;
    this.computeBlurs();
  }

  /** Test hook: use these blur levels instead of the GPU ones (so op math is compared on identical inputs). */
  setBlurs(m: Img, l: Img) {
    const gl = this.gl;
    this.drop(this.blurM);
    this.drop(this.blurL);
    this.blurM = this.newTex(m.w, m.h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, m.data);
    this.blurL = this.newTex(l.w, l.h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, l.data);
  }

  private drawTo(t: Tex) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
    gl.viewport(0, 0, t.w, t.h);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private computeBlurs() {
    const gl = this.gl;
    const src = this.src!;
    const s = Math.min(1, BLUR_EDGE / Math.max(src.w, src.h));
    const w = Math.max(1, Math.round(src.w * s));
    const h = Math.max(1, Math.round(src.h * s));
    const [internal, type] = this.floatTargets ? [gl.RGBA16F, gl.HALF_FLOAT] : [gl.RGBA8, gl.UNSIGNED_BYTE];
    const mk = () => this.newTex(w, h, internal, gl.RGBA, type, null);
    const small = mk();
    const tmp = mk();
    gl.useProgram(this.pass);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform1i(gl.getUniformLocation(this.pass, "u_tex"), 0);
    gl.uniform2f(gl.getUniformLocation(this.pass, "u_size"), w, h);
    this.drawTo(small);
    const blur = (sigmaFrac: number) => {
      const out = mk();
      const wts = gaussian(sigmaFrac * Math.max(w, h));
      const padded = new Float32Array(MAX_TAPS);
      padded.set(wts);
      gl.useProgram(this.gauss);
      gl.uniform1i(gl.getUniformLocation(this.gauss, "u_tex"), 0);
      gl.uniform1i(gl.getUniformLocation(this.gauss, "u_n"), wts.length);
      gl.uniform1fv(gl.getUniformLocation(this.gauss, "u_w"), padded);
      const dir = gl.getUniformLocation(this.gauss, "u_dir");
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, small.tex);
      gl.uniform2i(dir, 1, 0);
      this.drawTo(tmp);
      gl.bindTexture(gl.TEXTURE_2D, tmp.tex);
      gl.uniform2i(dir, 0, 1);
      this.drawTo(out);
      return out;
    };
    this.blurM = blur(SIGMA_M);
    this.blurL = blur(SIGMA_L);
    this.drop(small);
    this.drop(tmp);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private program(ops: Op[]): Prog {
    const key = signature(ops);
    let p = this.programs.get(key);
    if (!p) {
      const { source, slots } = buildFragment(ops);
      const prog = this.link(source);
      const loc = new Map<string, WebGLUniformLocation | null>();
      const names = ["u_src", "u_orig", "u_blurM", "u_blurL", "u_full", "u_tile", "u_rect", "u_band", "u_split", ...slots.flatMap((s) => s.uniforms.map((u) => u.name))];
      for (const n of names) loc.set(n, this.gl.getUniformLocation(prog, n));
      p = { prog, slots, loc };
      this.programs.set(key, p);
    }
    return p;
  }

  private opTexture(key: string, data: Uint8Array, kind: "curve" | "lut", size = 0) {
    const gl = this.gl;
    const hit = this.opTex.get(key);
    if (hit && hit.data === data) return hit.tex;
    const tex = hit?.tex ?? gl.createTexture()!;
    // upload on a scratch unit: binding here would otherwise replace whatever the active unit holds
    gl.activeTexture(gl.TEXTURE15);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (kind === "curve") {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    } else {
      gl.bindTexture(gl.TEXTURE_3D, tex);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, size, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    }
    this.opTex.set(key, { tex, data });
    return tex;
  }

  /** The output size for these ops at full source resolution. */
  outputSize(ops: Op[]) {
    if (!this.src) return { w: 0, h: 0 };
    const g = geometry(ops, this.src.w, this.src.h);
    return { w: g.outW, h: g.outH };
  }

  render(ops: Op[], o: RenderOptions = {}) {
    const gl = this.gl;
    if (!this.src || !this.blurM || !this.blurL) return;
    const g = geometry(ops, this.src.w, this.src.h);
    const W = o.width ?? g.outW;
    const H = o.height ?? g.outH;
    const tile = o.tile ?? { x: 0, y: 0, w: W, h: H };
    const p = this.program(ops);
    const frame = { aspect: W / H, longEdge: Math.max(W, H) };
    const active = activeOps(ops);
    if (o.offscreen) {
      if (!this.target || this.target.w !== tile.w || this.target.h !== tile.h) {
        this.drop(this.target);
        this.target = this.newTex(tile.w, tile.h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null, gl.NEAREST);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.target.tex, 0);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (this.canvas.width !== tile.w) this.canvas.width = tile.w;
      if (this.canvas.height !== tile.h) this.canvas.height = tile.h;
    }
    gl.viewport(0, 0, tile.w, tile.h);
    gl.useProgram(p.prog);
    const L = (n: string) => p.loc.get(n) ?? null;
    const bind = (unit: number, target: number, tex: WebGLTexture, name: string) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(target, tex);
      gl.uniform1i(L(name), unit);
    };
    bind(0, gl.TEXTURE_2D, this.src.tex, "u_src");
    bind(1, gl.TEXTURE_2D, this.blurM.tex, "u_blurM");
    bind(2, gl.TEXTURE_2D, this.blurL.tex, "u_blurL");
    bind(3, gl.TEXTURE_2D, (this.orig ?? this.src).tex, "u_orig");
    gl.uniform2f(L("u_full"), W, H);
    gl.uniform4f(L("u_tile"), tile.x, tile.y, tile.h, 0);
    gl.uniform4f(L("u_rect"), ...g.rect);
    gl.uniform4f(L("u_band"), ...g.band);
    gl.uniform1f(L("u_split"), o.split ?? 0);
    let unit = 4;
    p.slots.forEach((s, i) => {
      const pk = pack(active[i], frame);
      for (const u of s.uniforms) {
        const loc = L(u.name);
        if (u.type === "float") gl.uniform1f(loc, pk.f[u.key] as number);
        else if (u.type === "vec3") gl.uniform3fv(loc, pk.f[u.key] as number[]);
        else if (u.type === "sampler2D" && pk.curve) bind(unit++, gl.TEXTURE_2D, this.opTexture(`${i}:curve`, pk.curve, "curve"), u.name);
        else if (u.type === "sampler3D" && pk.lut) bind(unit++, gl.TEXTURE_3D, this.opTexture(`${i}:lut`, pk.lut.data, "lut", pk.lut.size), u.name);
      }
    });
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Pixels of the last offscreen render, top row first. */
  readPixels(): Img {
    const gl = this.gl;
    const t = this.target!;
    const raw = new Uint8Array(t.w * t.h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    const out = new Uint8ClampedArray(raw.length);
    const row = t.w * 4;
    for (let y = 0; y < t.h; y++) out.set(raw.subarray((t.h - 1 - y) * row, (t.h - y) * row), y * row);
    return { w: t.w, h: t.h, data: out };
  }

  /** Render the whole output offscreen in tiles and return the pixels (export path). */
  renderFull(ops: Op[], tileSize = 2048): Img {
    const { w: W, h: H } = this.outputSize(ops);
    const out = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y += tileSize)
      for (let x = 0; x < W; x += tileSize) {
        const tile = { x, y, w: Math.min(tileSize, W - x), h: Math.min(tileSize, H - y) };
        this.render(ops, { offscreen: true, tile, width: W, height: H });
        const px = this.readPixels();
        for (let r = 0; r < tile.h; r++) out.set(px.data.subarray(r * tile.w * 4, (r + 1) * tile.w * 4), ((y + r) * W + x) * 4);
      }
    this.drop(this.target);
    this.target = null;
    return { w: W, h: H, data: out };
  }

  releaseImage() {
    this.drop(this.src);
    this.drop(this.orig);
    this.orig = null;
    this.drop(this.blurM);
    this.drop(this.blurL);
    this.drop(this.target);
    this.src = this.blurM = this.blurL = this.target = null;
  }

  /** loseContext: false keeps the canvas usable for a new Pipeline (the preview canvas under React strict mode). */
  dispose(loseContext = true) {
    const gl = this.gl;
    this.releaseImage();
    for (const p of this.programs.values()) gl.deleteProgram(p.prog);
    for (const t of this.opTex.values()) gl.deleteTexture(t.tex);
    this.programs.clear();
    this.opTex.clear();
    gl.deleteProgram(this.pass);
    gl.deleteProgram(this.gauss);
    gl.deleteBuffer(this.buf);
    gl.deleteVertexArray(this.vao);
    gl.deleteFramebuffer(this.fbo);
    if (loseContext) gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

/** Test hook: the blur level as pixels, top row first. */
export function readBlur(p: Pipeline, which: "M" | "L"): Img {
  const any = p as unknown as { blurM: Tex; blurL: Tex; fbo: WebGLFramebuffer; gl: WebGL2RenderingContext };
  const t = which === "M" ? any.blurM : any.blurL;
  const gl = any.gl;
  gl.bindFramebuffer(gl.FRAMEBUFFER, any.fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
  const isFloat = gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE) === gl.FLOAT;
  const data = new Uint8ClampedArray(t.w * t.h * 4);
  if (isFloat) {
    const f = new Float32Array(t.w * t.h * 4);
    gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.FLOAT, f);
    for (let i = 0; i < f.length; i++) data[i] = Math.round(f[i] * 255);
  } else gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.UNSIGNED_BYTE, data);
  return { w: t.w, h: t.h, data };
}
