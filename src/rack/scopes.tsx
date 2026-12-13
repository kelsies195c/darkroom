"use client";

// Section scopes: a live screen at the top of a section, picked from what the section's controls move. A detail
// section gets a 100% loupe, a colour section a vectorscope, a tone section a histogram you can drag like the knobs.

import { type PointerEvent as PE, useEffect, useMemo, useRef, useState } from "react";
import { OPS } from "@/engine/ops";
import { BINS, computeStats } from "@/engine/stats";
import { useHost } from "./host";

export type ScopeKind = "loupe" | "vector" | "tone";

const DETAIL = new Set(["grain", "sharpen", "clarity", "halation", "bloom"]);
const COLOUR = new Set(["wb", "color", "hsl", "split", "grade", "bw", "lut"]);
const TONE = new Set(["exposure", "contrast", "tone", "fade"]);

export function scopeKind(ops: Set<string>, hasScreen: boolean): ScopeKind | null {
  const any = (s: Set<string>) => [...ops].some((o) => s.has(o));
  if (any(DETAIL)) return "loupe";
  if (any(COLOUR)) return "vector";
  if (!hasScreen && any(TONE)) return "tone";
  return null;
}

/** re-render on every edited frame (the studio publishes one ~120 ms after the photo settles) */
function useFrame() {
  const host = useHost();
  const [n, setN] = useState(0);
  useEffect(() => host.subscribeStats(() => setN((x) => x + 1)), [host]);
  return n;
}

export function Scope({ kind }: { kind: ScopeKind }) {
  if (kind === "loupe") return <Loupe />;
  if (kind === "vector") return <Vectorscope />;
  return <ToneScope />;
}

// ---------------------------------------------------------------------------------------------------------------

function Loupe() {
  const host = useHost();
  const frame = useFrame();
  const ref = useRef<HTMLCanvasElement>(null);
  const [at, setAt] = useState({ x: 0.5, y: 0.45 });
  const drag = useRef<{ x: number; y: number; at: { x: number; y: number } } | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !c.clientWidth) return;
    const img = host.loupe(at.x, at.y, Math.round(c.clientWidth), Math.round(c.clientHeight));
    if (!img) return;
    c.width = img.w;
    c.height = img.h;
    c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.w, img.h), 0, 0);
  }, [frame, at, host]);
  const move = (e: PE) => {
    const d = drag.current;
    if (!d) return;
    // one screen pixel = one photo pixel of a ~2000 px preview
    setAt({ x: Math.min(1, Math.max(0, d.at.x - (e.clientX - d.x) / 2000)), y: Math.min(1, Math.max(0, d.at.y - (e.clientY - d.y) / 1400)) });
  };
  return (
    <div className="scope loupe">
      <canvas
        ref={ref}
        role="img"
        aria-label="The edited photo at 100%"
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY, at };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={move}
        onPointerUp={() => (drag.current = null)}
      />
      <span className="scope-l">100%, drag to look around</span>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

const cbcr = (r: number, g: number, b: number) => [-0.168736 * r - 0.331264 * g + 0.5 * b, 0.5 * r - 0.418688 * g - 0.081312 * b];
const TARGETS: [string, number, number, number][] = [
  ["R", 0.75, 0, 0],
  ["Y", 0.75, 0.75, 0],
  ["G", 0, 0.75, 0],
  ["C", 0, 0.75, 0.75],
  ["B", 0, 0, 0.75],
  ["M", 0.75, 0, 0.75],
];

function Vectorscope() {
  const host = useHost();
  const frame = useFrame();
  const ref = useRef<HTMLCanvasElement>(null);
  const [lean, setLean] = useState("");
  useEffect(() => {
    const c = ref.current;
    const img = host.edited();
    if (!c || !img || !c.clientWidth) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const S = Math.round(c.clientWidth * dpr);
    c.width = c.height = S;
    const g = c.getContext("2d")!;
    const R = S / 2;
    const k = R * 3.4; // zoomed: real photos sit well inside the 75% targets, which are drawn as directions
    const at = (cb: number, cr: number): [number, number] => [R + cb * k, R - cr * k];
    g.clearRect(0, 0, S, S);
    g.strokeStyle = "rgba(255, 240, 220, 0.14)";
    g.lineWidth = dpr;
    for (const r of [0.92, 0.46]) {
      g.beginPath();
      g.arc(R, R, R * r, 0, Math.PI * 2);
      g.stroke();
    }
    g.beginPath();
    g.moveTo(R, R * 0.08);
    g.lineTo(R, S - R * 0.08);
    g.moveTo(R * 0.08, R);
    g.lineTo(S - R * 0.08, R);
    g.stroke();
    // the skin-tone line
    const [sx, sy] = at(...(cbcr(0.8, 0.55, 0.42) as [number, number]));
    g.strokeStyle = "rgba(242, 182, 50, 0.4)";
    g.beginPath();
    g.moveTo(R, R);
    g.lineTo(R + (sx - R) * 3, R + (sy - R) * 3);
    g.stroke();
    g.font = `600 ${9 * dpr}px system-ui`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    for (const [l, r, gg, b] of TARGETS) {
      const [cb, cr] = cbcr(r, gg, b);
      const d = Math.hypot(cb, cr);
      const [x, y] = [R + (cb / d) * R * 0.8, R - (cr / d) * R * 0.8];
      g.fillStyle = `rgba(${r * 340}, ${gg * 340}, ${b * 340}, 0.75)`;
      g.fillText(l, x, y);
    }
    // before in grey, now in its own colours
    const plot = (im: typeof img, colour: boolean, alpha: number) => {
      let mb = 0;
      let mr = 0;
      let n = 0;
      for (let i = 0; i < im.data.length; i += 8) {
        const r = im.data[i] / 255;
        const gg = im.data[i + 1] / 255;
        const b = im.data[i + 2] / 255;
        const [cb, cr] = cbcr(r, gg, b);
        const [x, y] = at(cb, cr);
        g.fillStyle = colour ? `rgba(${im.data[i]}, ${im.data[i + 1]}, ${im.data[i + 2]}, ${alpha})` : `rgba(200, 190, 180, ${alpha})`;
        g.fillRect(x, y, dpr * 1.4, dpr * 1.4);
        mb += cb;
        mr += cr;
        n++;
      }
      return [mb / Math.max(1, n), mr / Math.max(1, n)];
    };
    const orig = host.original();
    if (orig) plot(orig, false, 0.07);
    const [mb, mr] = plot(img, true, 0.4);
    // the average: where the whole frame leans
    const [ax, ay] = at(mb, mr);
    g.strokeStyle = "#fff";
    g.lineWidth = 1.5 * dpr;
    g.beginPath();
    g.moveTo(ax - 5 * dpr, ay);
    g.lineTo(ax + 5 * dpr, ay);
    g.moveTo(ax, ay - 5 * dpr);
    g.lineTo(ax, ay + 5 * dpr);
    g.stroke();
    const amt = Math.hypot(mb, mr);
    const hue = ((Math.atan2(mr, mb) * 180) / Math.PI + 360) % 360;
    const name = hue < 45 || hue >= 340 ? "magenta-red" : hue < 100 ? "red-orange" : hue < 150 ? "yellow" : hue < 200 ? "green" : hue < 260 ? "cyan" : "blue";
    setLean(amt < 0.02 ? "Neutral" : `Leans ${name}`);
  }, [frame, host]);
  return (
    <div className="scope vscope">
      <canvas ref={ref} role="img" aria-label={`Vectorscope of the edited photo. ${lean}.`} />
      <div className="scope-side">
        <span className="scope-t">Vectorscope</span>
        <span className="scope-v">{lean}</span>
        <span className="scope-l">Grey: before. Colour: now. The cross is the average; the gold line is skin tone.</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

const ZONES = [
  { label: "Shadows", op: "tone", key: "shadows" },
  { label: "Exposure", op: "exposure", key: "ev" },
  { label: "Highlights", op: "tone", key: "highlights" },
] as const;

function ToneScope() {
  const host = useHost();
  const frame = useFrame();
  const ref = useRef<HTMLCanvasElement>(null);
  const [hot, setHot] = useState(-1);
  const drag = useRef<{ zone: number; x: number; v0: number; v: number } | null>(null);
  const before = useMemo(() => {
    const o = host.original();
    return o ? computeStats(o).hist.l : null;
  }, [host]);
  // the $state behind each zone, if the rack has one
  const bound = ZONES.map((z) => {
    const name = Object.entries(host.targets).find(([, ts]) => ts.length === 1 && ts[0].op === z.op && ts[0].key === z.key)?.[0];
    const spec = (OPS as Record<string, { params: Record<string, { min?: number; max?: number }> }>)[z.op].params[z.key];
    return name && host.fields.has(name) ? { name, min: spec.min ?? -1, max: spec.max ?? 1 } : null;
  });
  useEffect(() => {
    const c = ref.current;
    const s = host.stats();
    if (!c || !s || !c.clientWidth) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = (c.width = Math.round(c.clientWidth * dpr));
    const H = (c.height = Math.round(c.clientHeight * dpr));
    const g = c.getContext("2d")!;
    g.clearRect(0, 0, W, H);
    if (hot >= 0) {
      g.fillStyle = "rgba(255, 132, 102, 0.12)";
      g.fillRect((hot * W) / 3, 0, W / 3, H);
    }
    g.strokeStyle = "rgba(255, 240, 220, 0.1)";
    for (const x of [W / 3, (2 * W) / 3]) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, H);
      g.stroke();
    }
    const shape = (h: number[]) => {
      const peak = Math.max(1, ...h.slice(1, -1));
      g.beginPath();
      g.moveTo(0, H);
      h.forEach((n, i) => g.lineTo(((i + 0.5) / BINS) * W, H - Math.min(1, Math.sqrt(n / peak)) * H * 0.9));
      g.lineTo(W, H);
      g.closePath();
    };
    if (before) {
      shape(before);
      g.strokeStyle = "rgba(200, 190, 180, 0.45)";
      g.lineWidth = dpr;
      g.stroke();
    }
    shape(s.hist.l);
    g.fillStyle = "rgba(246, 236, 223, 0.7)";
    g.fill();
  }, [frame, hot, before, host]);
  const zoneAt = (e: PE) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.min(2, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * 3)));
  };
  return (
    <div className="scope tscope">
      <canvas
        ref={ref}
        role="img"
        aria-label="Histogram of the edited photo; drag a zone to move its control"
        data-drag={bound.some(Boolean) || undefined}
        onPointerDown={(e) => {
          const z = zoneAt(e);
          const b = bound[z];
          if (!b) return;
          const v0 = getValue(host, b.name);
          drag.current = { zone: z, x: e.clientX, v0, v: v0 };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return setHot(bound[zoneAt(e)] ? zoneAt(e) : -1);
          const b = bound[d.zone]!;
          const r = e.currentTarget.getBoundingClientRect();
          const span = (b.max - b.min) * (ZONES[d.zone].key === "ev" ? 0.35 : 0.6);
          d.v = Math.round(Math.min(b.max, Math.max(b.min, d.v0 + ((e.clientX - d.x) / r.width) * span)) * 100) / 100;
          host.fields.get(b.name)?.set(d.v);
        }}
        onPointerUp={() => {
          const d = drag.current;
          drag.current = null;
          if (d && d.v !== d.v0) host.commit(`${ZONES[d.zone].label} ${d.v.toFixed(2)}`);
        }}
        onPointerLeave={() => !drag.current && setHot(-1)}
      />
      <div className="tscope-zones" aria-hidden>
        {ZONES.map((z, i) => (
          <span key={z.label} data-on={!!bound[i] || undefined}>
            {bound[i] ? `↔ ${z.label}` : z.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function getValue(host: ReturnType<typeof useHost>, name: string): number {
  const v = host.fields.get(name)?.get();
  return typeof v === "number" ? v : 0;
}
