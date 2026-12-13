// Getting photos in and out. Everything stays in the browser: decode with createImageBitmap (EXIF orientation
// applied), preview at screen size, export at full size through an OffscreenCanvas WebGL2 pipeline in tiles.

import { Pipeline } from "@/engine/pipeline";
import type { Op } from "@/engine/ops";

export const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif";

export const isHeic = (f: { name?: string; type?: string }) => /\.(heic|heif)$/i.test(f.name ?? "") || /image\/hei[cf]/i.test(f.type ?? "");

export const HEIC_MESSAGE =
  "This browser can't open HEIC photos. On iPhone, pick the photo from the Photos library (it converts to JPEG), or set Camera › Formats › Most Compatible.";

export async function decodeFile(file: Blob & { name?: string }): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    if (isHeic(file)) throw new Error(HEIC_MESSAGE);
    throw new Error("That file isn't a photo this browser can open. Try a JPEG, PNG or WebP.");
  }
}

export async function decodeUrl(url: string): Promise<ImageBitmap> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Couldn't load ${url}`);
  return decodeFile(await res.blob());
}

/** A copy that fits maxEdge (never upscaled). */
export async function fitBitmap(src: ImageBitmap, maxEdge: number): Promise<ImageBitmap> {
  const s = Math.min(1, maxEdge / Math.max(src.width, src.height));
  if (s === 1) return createImageBitmap(src);
  return createImageBitmap(src, { resizeWidth: Math.round(src.width * s), resizeHeight: Math.round(src.height * s), resizeQuality: "high" });
}

export type ExportOptions = {
  format: "image/jpeg" | "image/png";
  quality?: number;
  /** an edge-print strip under the photo: the look name and its settings */
  strip?: { title: string; detail: string } | null;
};

export type ExportResult = { blob: Blob; width: number; height: number; scaled: boolean; ms: number };

/** Full-resolution render. Photos larger than the GPU's texture limit are scaled to fit it (noted in the result). */
export async function exportImage(full: ImageBitmap, ops: Op[], o: ExportOptions): Promise<ExportResult> {
  const t0 = performance.now();
  const canvas = new OffscreenCanvas(1, 1);
  const pipe = new Pipeline(canvas);
  try {
    const limit = Math.min(pipe.maxTexture, 16384);
    const scaled = Math.max(full.width, full.height) > limit;
    const src = scaled ? await fitBitmap(full, limit) : full;
    pipe.setSource(src);
    const img = pipe.renderFull(ops);
    if (src !== full) src.close();
    pipe.releaseImage();
    const stripH = o.strip ? Math.round(Math.max(40, img.h * 0.045)) : 0;
    const out = new OffscreenCanvas(img.w, img.h + stripH);
    const ctx = out.getContext("2d")!;
    ctx.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.w, img.h), 0, 0);
    if (o.strip) drawStrip(ctx, img.w, img.h, stripH, o.strip);
    const blob = await out.convertToBlob({ type: o.format, quality: o.quality ?? 0.92 });
    return { blob, width: img.w, height: img.h + stripH, scaled, ms: performance.now() - t0 };
  } finally {
    pipe.dispose();
  }
}

function drawStrip(ctx: OffscreenCanvasRenderingContext2D, w: number, y: number, h: number, s: { title: string; detail: string }) {
  ctx.fillStyle = "#0b0a0a";
  ctx.fillRect(0, y, w, h);
  const size = Math.round(h * 0.36);
  const pad = Math.round(h * 0.5);
  ctx.textBaseline = "middle";
  ctx.font = `600 ${size}px "Barlow Condensed", "Arial Narrow", sans-serif`;
  ctx.fillStyle = "#e8402a";
  const mark = "DARKROOM  ▸  ";
  ctx.fillText(mark, pad, y + h / 2);
  const mw = ctx.measureText(mark).width;
  ctx.fillStyle = "#efe9e4";
  ctx.fillText(s.title.toUpperCase(), pad + mw, y + h / 2);
  ctx.font = `500 ${Math.round(size * 0.82)}px "IBM Plex Mono", monospace`;
  ctx.fillStyle = "#8d8580";
  ctx.textAlign = "right";
  ctx.fillText(s.detail, w - pad, y + h / 2, w * 0.55);
  ctx.textAlign = "left";
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
