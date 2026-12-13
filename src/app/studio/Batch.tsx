"use client";

// Apply a saved look to several photos at once: the recipe is evaluated from the saved program, no model call.

import { useEffect, useMemo, useRef, useState } from "react";
import { Pipeline } from "@/engine/pipeline";
import { decodeFile, decodeUrl, download, exportImage, fitBitmap } from "@/lib/image";
import { zip, type Preset } from "@/lib/presets";
import { evaluateProgram } from "@/rack/program";
import { SAMPLES } from "@/data/samples";

type Item = { id: string; name: string; load: () => Promise<ImageBitmap>; preview?: string; full?: ImageBitmap };

export function Batch({ preset, current, onClose, onDone }: { preset: Preset; current: { sample?: string } | null; onClose: () => void; onDone: (n: number) => void }) {
  const ops = useMemo(() => evaluateProgram(preset.program, preset.state).ops, [preset]);
  const initial = useMemo(
    () =>
      SAMPLES.filter((s) => s.id !== current?.sample)
        .slice(0, 4)
        .map<Item>((s) => ({ id: s.id, name: s.name, load: () => decodeUrl(s.src) })),
    [current?.sample],
  );
  const [items, setItems] = useState<Item[]>(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialog.current?.focus();
  }, []);

  // previews: one small offscreen pipeline, photos one after another
  useEffect(() => {
    let alive = true;
    const pending = items.filter((i) => !i.preview);
    if (!pending.length) return;
    (async () => {
      const pipe = new Pipeline(new OffscreenCanvas(1, 1));
      try {
        for (const it of pending) {
          const full = await it.load();
          const small = await fitBitmap(full, 520);
          pipe.setSource(small);
          const img = pipe.renderFull(ops);
          small.close();
          const c = new OffscreenCanvas(img.w, img.h);
          c.getContext("2d")!.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.w, img.h), 0, 0);
          const url = URL.createObjectURL(await c.convertToBlob({ type: "image/jpeg", quality: 0.85 }));
          if (!alive) return;
          setItems((list) => list.map((x) => (x.id === it.id ? { ...x, preview: url, full } : x)));
        }
      } finally {
        pipe.dispose();
      }
    })();
    return () => {
      alive = false;
    };
  }, [items, ops]);

  const all = async () => {
    setBusy("Developing full-size files…");
    try {
      const files: { name: string; data: Uint8Array }[] = [];
      for (const [n, it] of items.entries()) {
        setBusy(`Developing ${n + 1} of ${items.length}…`);
        const full = it.full ?? (await it.load());
        const res = await exportImage(full, ops, { format: "image/jpeg", quality: 0.92 });
        files.push({ name: `${it.name.replace(/[^\w-]+/g, "-").toLowerCase()}-${preset.name.replace(/[^\w]+/g, "-").toLowerCase()}.jpg`, data: new Uint8Array(await res.blob.arrayBuffer()) });
      }
      download(new Blob([zip(files) as Uint8Array<ArrayBuffer>], { type: "application/zip" }), `darkroom-${preset.name.replace(/[^\w]+/g, "-").toLowerCase()}.zip`);
      onDone(items.length);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="modal-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal batch" role="dialog" aria-modal="true" aria-label={`Batch: ${preset.name}`} tabIndex={-1} ref={dialog} onKeyDown={(e) => e.key === "Escape" && onClose()}>
        <header className="modal-head">
          <div>
            <h2>{preset.name}</h2>
            <p className="muted">Applied from the saved program and its values. 0 model calls.</p>
          </div>
          <button type="button" className="tb-icon" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        <ul className="batch-grid">
          {items.map((it, i) => (
            <li key={it.id} style={{ "--i": i } as React.CSSProperties}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {it.preview ? <img src={it.preview} alt={`${it.name} with ${preset.name}`} className="batch-img" /> : <span className="batch-wait" />}
              <span className="batch-name">{it.name}</span>
              <button type="button" className="link danger" onClick={() => setItems((l) => l.filter((x) => x.id !== it.id))} aria-label={`Remove ${it.name}`}>
                Remove
              </button>
            </li>
          ))}
        </ul>
        <footer className="modal-foot">
          <button type="button" className="btn" data-variant="ghost" onClick={() => fileRef.current?.click()}>
            Add photos…
          </button>
          <button type="button" className="btn" data-variant="primary" disabled={!items.length || !!busy} onClick={() => void all()}>
            {busy ?? `Download ${items.length} full-size (.zip)`}
          </button>
        </footer>
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          hidden
          onChange={(e) => {
            const fs = [...(e.target.files ?? [])];
            e.target.value = "";
            setItems((l) => [...l, ...fs.map<Item>((f, k) => ({ id: `${f.name}-${Date.now()}-${k}`, name: f.name.replace(/\.[a-z0-9]+$/i, ""), load: () => decodeFile(f) }))]);
          }}
        />
      </div>
    </div>
  );
}
