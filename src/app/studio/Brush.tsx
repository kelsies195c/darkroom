"use client";

// Painting the area of a content edit on the photo: starts from the current mask, paints or erases, then hands the
// mask back at the preview's size. The overlay sits exactly on the canvas.

import { useEffect, useRef, useState } from "react";
import type { Mask } from "@/gen/mask";

export function Brush({ mask, onDone, onCancel }: { mask: Mask; onDone: (m: Mask) => void; onCancel: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const data = useRef(new Uint8Array(mask.data));
  const [size, setSize] = useState(0.04);
  const [erase, setErase] = useState(false);
  const down = useRef(false);
  const last = useRef<[number, number] | null>(null);

  const paint = () => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext("2d")!;
    const img = g.createImageData(mask.w, mask.h);
    for (let i = 0; i < data.current.length; i++) {
      const v = data.current[i];
      img.data[i * 4] = 232;
      img.data[i * 4 + 1] = 64;
      img.data[i * 4 + 2] = 42;
      img.data[i * 4 + 3] = v ? 120 : 0;
    }
    g.putImageData(img, 0, 0);
  };
  useEffect(paint, [mask]);

  const dab = (x: number, y: number) => {
    const r = size * Math.max(mask.w, mask.h);
    const from = last.current ?? [x, y];
    const steps = Math.max(1, Math.ceil(Math.hypot(x - from[0], y - from[1]) / (r / 3)));
    for (let s = 1; s <= steps; s++) {
      const cx = from[0] + ((x - from[0]) * s) / steps;
      const cy = from[1] + ((y - from[1]) * s) / steps;
      for (let yy = Math.max(0, Math.floor(cy - r)); yy < Math.min(mask.h, Math.ceil(cy + r)); yy++)
        for (let xx = Math.max(0, Math.floor(cx - r)); xx < Math.min(mask.w, Math.ceil(cx + r)); xx++)
          if ((xx - cx) ** 2 + (yy - cy) ** 2 <= r * r) data.current[yy * mask.w + xx] = erase ? 0 : 255;
    }
    last.current = [x, y];
    paint();
  };
  const at = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    dab(((e.clientX - r.left) / r.width) * mask.w, ((e.clientY - r.top) / r.height) * mask.h);
  };

  return (
    // the stage drags the before/after wipe: keep its pointer handling off the brush and its buttons
    <div className="brush-layer" onPointerDown={(e) => e.stopPropagation()} onPointerMove={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
      <canvas
        ref={ref}
        width={mask.w}
        height={mask.h}
        className="brush-canvas"
        aria-label="Paint over the area to change"
        onPointerDown={(e) => {
          e.stopPropagation();
          down.current = true;
          last.current = null;
          e.currentTarget.setPointerCapture(e.pointerId);
          at(e);
        }}
        onPointerMove={(e) => down.current && at(e)}
        onPointerUp={() => {
          down.current = false;
          last.current = null;
        }}
      />
      <div className="brush-bar" role="toolbar" aria-label="Selection brush">
        <div className="seg-track" role="radiogroup" aria-label="Brush">
          <button type="button" role="radio" aria-checked={!erase} onClick={() => setErase(false)}>
            Paint
          </button>
          <button type="button" role="radio" aria-checked={erase} onClick={() => setErase(true)}>
            Erase
          </button>
        </div>
        <label className="brush-size">
          <span>Size</span>
          <input type="range" min={0.01} max={0.12} step={0.005} value={size} onChange={(e) => setSize(Number(e.target.value))} />
        </label>
        <button
          type="button"
          className="gen-btn"
          onClick={() => {
            data.current.fill(0);
            paint();
          }}
        >
          Clear
        </button>
        <button type="button" className="gen-btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="gen-btn" data-primary onClick={() => onDone({ w: mask.w, h: mask.h, data: data.current })}>
          Use selection
        </button>
      </div>
    </div>
  );
}
