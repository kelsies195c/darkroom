"use client";

// The views of the generic rack controls. Each is small and knows nothing about looks: the model composes them.

import { type ComponentRenderProps, useIsStreaming, useStateField, useTriggerAction } from "@openuidev/react-lang";
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { evalCurve, type CurvePoint } from "@/engine/luts";
import { parseExpression, tokenize } from "@openuidev/lang-core";
import { useHost, useStats } from "./host";
import { Scope, scopeKind } from "./scopes";

type R = ComponentRenderProps<Record<string, any>>;
type Binding = { __reactive?: string; target?: string } | undefined;

const targetOf = (v: unknown) => ((v as Binding)?.__reactive === "assign" ? (v as Binding)!.target ?? null : null);
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const decimals = (step: number) => (step >= 1 ? 0 : Math.min(3, Math.max(0, Math.ceil(-Math.log10(step) - 1e-9))));
const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);

function fmt(v: number, step: number, min: number, unit?: string) {
  const s = v.toFixed(decimals(step));
  const signed = min < 0 && v > 0 ? `+${s}` : s;
  return `${signed}${unit ?? ""}`;
}

/** Entrance index + spotlight + entering flag for one control. */
function useCtl(target: string | null) {
  const host = useHost();
  const [i] = useState(() => host.nextIndex());
  const spot = !!target && host.spotlight.has(target);
  return { host, style: { "--i": i } as CSSProperties, spot, sweep: (host.entering || spot) && !host.reducedMotion };
}

/** A value that sweeps from `from` to `to` once on mount (knobs sweeping to their starting values). */
const spring = (k: number) => (k >= 1 ? 1 : 1 - Math.exp(-6 * k) * Math.cos(k * 7.5)); // overshoots a touch, settles

/** The shown value of a control: sweeps from `from` on mount when `enabled`, and glides to a new value set from
 *  outside (a follow-up edit) while `glide` is on. Only the needle moves; the photo already has the new value. */
function useSweep(to: number, from: number, enabled: boolean, glide = false) {
  const [shown, setShown] = useState(enabled ? from : to);
  const anim = useRef<{ raf: number; active: boolean }>({ raf: 0, active: enabled });
  const last = useRef(enabled ? from : to);
  const run = (a: number, b: number, dur: number) => {
    cancelAnimationFrame(anim.current.raf);
    anim.current.active = true;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / dur);
      last.current = a + (b - a) * spring(k);
      setShown(last.current);
      if (k < 1) anim.current.raf = requestAnimationFrame(tick);
      else anim.current.active = false;
    };
    anim.current.raf = requestAnimationFrame(tick);
  };
  useEffect(() => {
    if (enabled) run(from, to, 900);
    return () => cancelAnimationFrame(anim.current.raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (glide && !anim.current.active && Math.abs(last.current - to) > 1e-9) run(last.current, to, 700);
    else if (!anim.current.active) last.current = to;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [to]);
  return anim.current.active ? shown : to;
}

// ---------------------------------------------------------------------------------------------------------------
// Layout

export function RackView({ props, renderNode }: R) {
  const host = useHost();
  const streaming = useIsStreaming();
  useLayoutEffect(() => {
    host.setRecipe(props.recipe, String(props.title ?? ""));
  });
  const ops: string[] = Array.isArray(props.recipe) ? props.recipe.map((o: { op?: string; on?: boolean }) => (o && o.on === false ? `${o.op}·off` : String(o?.op ?? ""))).filter(Boolean) : [];
  return (
    <div className="rack" data-entering={host.entering || undefined} data-streaming={streaming || undefined}>
      <header className="rack-head">
        <h2 className="rack-title">{props.title || " "}</h2>
        {props.note ? <p className="rack-note">{String(props.note)}</p> : null}
        {ops.length > 0 && (
          <ol className="recipe" aria-label="Recipe, in order">
            {ops.map((o, i) => (
              <li key={`${i}-${o}`} className={o.endsWith("·off") ? "off" : undefined} style={{ "--i": i } as CSSProperties}>
                {o.replace("·off", "")}
              </li>
            ))}
          </ol>
        )}
      </header>
      <div className="rack-body">{renderNode(props.children)}</div>
      {Object.keys(host.defaults).map((n) => (
        <Bridge key={n} name={n} />
      ))}
    </div>
  );
}

// A setter for one $state, controls or not: lets drags outside the rack (the histogram, the photo) move a value, and
// the knob bound to it turns with it.
const VALUE_EXPR = parseExpression(tokenize("$value"));
function Bridge({ name }: { name: string }) {
  const host = useHost();
  const field = useStateField(name, { __reactive: "assign", target: name, expr: VALUE_EXPR } as never);
  const latest = useRef(field);
  latest.current = field;
  useEffect(() => {
    host.fields.set(name, { get: () => latest.current.value, set: (v) => latest.current.setValue(v as never) });
    return () => {
      host.fields.delete(name);
    };
  }, [host, name]);
  return null;
}

type Node = { type?: string; typeName?: string; props?: Record<string, unknown> };
/** the $states a section's controls bind, and whether it already has a screen (curve, histogram) */
function sectionParts(node: unknown, out = { targets: [] as string[], screen: false }) {
  if (Array.isArray(node)) node.forEach((n) => sectionParts(n, out));
  else if (node && typeof node === "object" && (node as Node).type === "element") {
    const n = node as Node;
    if (n.typeName === "Curve" || n.typeName === "Histogram") out.screen = true;
    const t = targetOf(n.props?.value);
    if (t) out.targets.push(t);
    for (const v of Object.values(n.props ?? {})) sectionParts(v, out);
  }
  return out;
}

export function SectionView({ props, renderNode }: R) {
  const { style, host } = useCtl(null);
  const streaming = useIsStreaming();
  const parts = sectionParts(props.children);
  const kind = streaming ? null : scopeKind(new Set(parts.targets.flatMap((t) => (host.targets[t] ?? []).map((x) => x.op))), parts.screen);
  const show = !!kind && host.claimScope(kind, String(props.title ?? ""));
  return (
    <section className="sec ctl" style={style}>
      <h3 className="sec-title">
        {props.title}
        {props.hint ? <span className="sec-hint">{String(props.hint)}</span> : null}
      </h3>
      {show && <Scope kind={kind!} />}
      <div className="sec-body">{renderNode(props.children)}</div>
    </section>
  );
}

export const RowView = ({ props, renderNode }: R) => <div className="row">{renderNode(props.children)}</div>;
export const StackView = ({ props, renderNode }: R) => <div className="stack">{renderNode(props.children)}</div>;

// ---------------------------------------------------------------------------------------------------------------
// Knob

const KNOB_SIZE = { sm: 52, md: 64, lg: 88 } as const;
const A0 = -135;
const A1 = 135;

function polar(cx: number, cy: number, r: number, deg: number) {
  const a = (deg * Math.PI) / 180;
  return [cx + r * Math.sin(a), cy - r * Math.cos(a)] as const;
}
function arc(cx: number, cy: number, r: number, a: number, b: number) {
  const [s, e] = a <= b ? [a, b] : [b, a];
  const [x0, y0] = polar(cx, cy, r, s);
  const [x1, y1] = polar(cx, cy, r, e);
  return `M ${x0} ${y0} A ${r} ${r} 0 ${e - s > 180 ? 1 : 0} 1 ${x1} ${y1}`;
}

export function KnobView({ props }: R) {
  const target = targetOf(props.value);
  const field = useStateField<number>("knob", props.value);
  const { host, style, spot, sweep } = useCtl(target);
  const min = num(props.min, 0);
  const max = num(props.max, 1) > min ? num(props.max, 1) : min + 1;
  const step = num(props.step, (max - min) / 100) || (max - min) / 100;
  const val = clamp(num(field.value, min), min, max);
  const origin = min < 0 && max > 0 ? 0 : min;
  const shown = useSweep(val, origin, sweep, spot && !host.reducedMotion);
  const size = KNOB_SIZE[(props.size as keyof typeof KNOB_SIZE) ?? "md"] ?? KNOB_SIZE.md;
  const [drag, setDrag] = useState(false);
  const start = useRef<{ x: number; y: number; v: number } | null>(null);
  const toAngle = (v: number) => A0 + ((v - min) / (max - min)) * (A1 - A0);
  const angle = toAngle(shown);
  const snap = (v: number) => Number(clamp(Math.round(v / step) * step, min, max).toFixed(6));
  const set = (v: number) => field.setValue(snap(v));
  const label = String(props.label ?? "");
  const text = fmt(val, step, min, props.unit);
  const ticks = 27;
  const reset = () => {
    const d = target ? host.defaults[target] : undefined;
    if (typeof d === "number") {
      set(d);
      host.commit(`${label} reset`);
    }
  };
  return (
    <div className="knob ctl" data-size={props.size ?? "md"} data-spot={spot || undefined} data-drag={drag || undefined} style={style}>
      <div
        className="knob-dial"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Number(val.toFixed(4))}
        aria-valuetext={text}
        style={{ width: size, height: size }}
        onPointerDown={(e) => {
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
          start.current = { x: e.clientX, y: e.clientY, v: val };
          setDrag(true);
        }}
        onPointerMove={(e) => {
          if (!start.current) return;
          const d = (e.clientX - start.current.x - (e.clientY - start.current.y)) / (e.shiftKey ? 900 : 180);
          set(start.current.v + d * (max - min));
        }}
        onPointerUp={() => {
          if (start.current && start.current.v !== val) host.commit(`${label} ${text}`);
          start.current = null;
          setDrag(false);
        }}
        onPointerCancel={() => {
          start.current = null;
          setDrag(false);
        }}
        onDoubleClick={reset}
        onKeyDown={(e) => {
          const big = e.shiftKey ? 10 : 1;
          const k = e.key;
          if (k === "ArrowUp" || k === "ArrowRight") set(val + step * big);
          else if (k === "ArrowDown" || k === "ArrowLeft") set(val - step * big);
          else if (k === "PageUp") set(val + step * 10);
          else if (k === "PageDown") set(val - step * 10);
          else if (k === "Home") set(min);
          else if (k === "End") set(max);
          else return;
          e.preventDefault();
        }}
        onKeyUp={(e) => {
          if (/Arrow|Page|Home|End/.test(e.key)) host.commit(`${label} ${text}`);
        }}
      >
        <svg viewBox="0 0 100 100" className="knob-ring" aria-hidden>
          {Array.from({ length: ticks }, (_, i) => {
            const a = A0 + (i / (ticks - 1)) * (A1 - A0);
            const major = i % 13 === 0;
            const [x0, y0] = polar(50, 50, major ? 41 : 43, a);
            const [x1, y1] = polar(50, 50, 48, a);
            return <line key={i} x1={x0} y1={y0} x2={x1} y2={y1} className={major ? "tick major" : "tick"} />;
          })}
          <path d={arc(50, 50, 37.5, A0, A1)} className="knob-track" />
          {Math.abs(angle - toAngle(origin)) > 0.5 && <path d={arc(50, 50, 37.5, toAngle(origin), angle)} className="knob-arc" />}
        </svg>
        <div className="knob-cap" style={{ transform: `rotate(${angle}deg)` }}>
          <span className="knob-pointer" />
        </div>
        {drag && <span className="knob-bubble">{text}</span>}
      </div>
      <span className="ctl-label">{label}</span>
      <span className="ctl-value">{text}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Slider (a native range: keyboard and screen readers for free)

const TRACKS: Record<string, string> = {
  temp: "linear-gradient(90deg, #4a7dd8, #c9c4bd 50%, #e8a33a)",
  tint: "linear-gradient(90deg, #3fae5a, #c9c4bd 50%, #c94fb8)",
  hue: "linear-gradient(90deg, #e5432d, #e8c33a, #4fbf5a, #3fb5c9, #4a62d8, #b44fd0, #e5432d)",
  mono: "linear-gradient(90deg, #050505, #f2efe9)",
};

export function SliderView({ props }: R) {
  const target = targetOf(props.value);
  const field = useStateField<number>("slider", props.value);
  const { host, style, spot, sweep } = useCtl(target);
  const min = num(props.min, 0);
  const max = num(props.max, 1) > min ? num(props.max, 1) : min + 1;
  const step = num(props.step, (max - min) / 200) || (max - min) / 200;
  const val = clamp(num(field.value, min), min, max);
  const origin = min < 0 && max > 0 ? 0 : min;
  const shown = useSweep(val, origin, sweep, spot && !host.reducedMotion);
  const label = String(props.label ?? "");
  const text = fmt(val, step, min, props.unit);
  const pct = (v: number) => ((v - min) / (max - min)) * 100;
  const track = TRACKS[props.track as string];
  const lo = Math.min(pct(origin), pct(shown));
  const hi = Math.max(pct(origin), pct(shown));
  const commit = () => host.commit(`${label} ${text}`);
  return (
    <div className="fader ctl" data-spot={spot || undefined} style={style}>
      <div className="fader-head">
        <span
          className="ctl-label"
          onDoubleClick={() => {
            const d = target ? host.defaults[target] : undefined;
            if (typeof d === "number") field.setValue(d);
          }}
        >
          {label}
        </span>
        <span className="ctl-value">{text}</span>
      </div>
      <div className="fader-rail" data-painted={track ? true : undefined} style={{ "--track": track, "--lo": `${lo}%`, "--hi": `${hi}%`, "--pos": `${pct(shown)}%` } as CSSProperties}>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={shown}
          aria-label={label}
          aria-valuetext={text}
          onChange={(e) => field.setValue(Number(e.target.value))}
          onPointerUp={commit}
          onKeyUp={commit}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Curve

const CH_COLOR: Record<string, string> = { rgb: "#efe9e4", r: "#ff5a4a", g: "#5fd47a", b: "#5a9dff" };

export function CurveView({ props }: R) {
  const target = targetOf(props.value);
  const field = useStateField<number[][]>("curve", props.value);
  const { host, style, spot } = useCtl(target);
  const stats = useStats();
  const raw = Array.isArray(field.value) ? field.value : [[0, 0], [1, 1]];
  const pts = raw.filter((p) => Array.isArray(p) && p.length >= 2).map((p) => [clamp(Number(p[0]), 0, 1), clamp(Number(p[1]), 0, 1)] as CurvePoint);
  const box = useRef<SVGSVGElement>(null);
  const dragging = useRef<number | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const label = String(props.label ?? "Curve");
  const color = CH_COLOR[(props.channel as string) ?? "rgb"] ?? CH_COLOR.rgb;
  const W = 240;
  const H = 150;
  const toXY = (p: CurvePoint) => [p[0] * W, (1 - p[1]) * H] as const;
  const fromEvent = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp(1 - (e.clientY - r.top) / r.height, 0, 1)] as CurvePoint;
  };
  const write = (next: CurvePoint[]) => field.setValue(next.map(([x, y]) => [Number(x.toFixed(3)), Number(y.toFixed(3))]));
  const move = (i: number, p: CurvePoint) => {
    const next = pts.map((q) => [...q] as CurvePoint);
    const lo = i === 0 ? 0 : next[i - 1][0] + 0.02;
    const hi = i === next.length - 1 ? 1 : next[i + 1][0] - 0.02;
    next[i] = [clamp(p[0], lo, hi), p[1]];
    write(next);
  };
  const path = Array.from({ length: 65 }, (_, k) => {
    const x = k / 64;
    return `${k ? "L" : "M"} ${x * W} ${(1 - evalCurve(pts, x)) * H}`;
  }).join(" ");
  const hist = stats?.hist.l;
  const hmax = hist ? Math.max(...hist.slice(1, -1), 1) : 1;
  return (
    <div className="curve ctl" data-spot={spot || undefined} style={style}>
      <div className="fader-head">
        <span className="ctl-label">{label}</span>
        <span className="ctl-value">{active !== null && pts[active] ? `${Math.round(pts[active][0] * 255)} → ${Math.round(pts[active][1] * 255)}` : `${pts.length} points`}</span>
      </div>
      <svg
        ref={box}
        className="curve-box"
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="group"
        aria-label={`${label}: tone curve. Tab to a point, arrows move it.`}
        onPointerDown={(e) => {
          if ((e.target as Element).tagName === "circle") return;
          if (pts.length >= 8) return;
          const p = fromEvent(e);
          const next = [...pts, p].sort((a, b) => a[0] - b[0]);
          write(next);
          dragging.current = next.indexOf(p);
          setActive(dragging.current);
          box.current!.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (dragging.current !== null) move(dragging.current, fromEvent(e));
        }}
        onPointerUp={() => {
          if (dragging.current !== null) host.commit(`${label} point`);
          dragging.current = null;
        }}
      >
        {hist && (
          <path
            className="curve-hist"
            d={`M 0 ${H} ${hist.map((h, i) => `L ${((i + 0.5) / hist.length) * W} ${H - Math.min(1, h / hmax) * H * 0.9}`).join(" ")} L ${W} ${H} Z`}
          />
        )}
        {[0.25, 0.5, 0.75].map((g) => (
          <g key={g} className="curve-grid">
            <line x1={g * W} y1={0} x2={g * W} y2={H} />
            <line x1={0} y1={g * H} x2={W} y2={g * H} />
          </g>
        ))}
        <line className="curve-diag" x1={0} y1={H} x2={W} y2={0} />
        <path d={path} className="curve-line" style={{ stroke: color }} />
        {pts.map((p, i) => {
          const [x, y] = toXY(p);
          return (
            <circle
              key={i}
              cx={x}
              cy={y}
              r={active === i ? 6.5 : 5}
              className="curve-pt"
              tabIndex={0}
              role="slider"
              aria-label={`${label} point ${i + 1}`}
              aria-valuemin={0}
              aria-valuemax={255}
              aria-valuenow={Math.round(p[1] * 255)}
              onPointerDown={(e) => {
                e.stopPropagation();
                dragging.current = i;
                setActive(i);
                box.current!.setPointerCapture(e.pointerId);
              }}
              onDoubleClick={() => {
                if (i === 0 || i === pts.length - 1) return;
                write(pts.filter((_, k) => k !== i));
                host.commit(`${label} point removed`);
              }}
              onFocus={() => setActive(i)}
              onKeyDown={(e) => {
                const d = e.shiftKey ? 0.05 : 0.01;
                const k = e.key;
                if (k === "ArrowUp") move(i, [p[0], clamp(p[1] + d, 0, 1)]);
                else if (k === "ArrowDown") move(i, [p[0], clamp(p[1] - d, 0, 1)]);
                else if (k === "ArrowRight") move(i, [p[0] + d, p[1]]);
                else if (k === "ArrowLeft") move(i, [p[0] - d, p[1]]);
                else return;
                e.preventDefault();
              }}
              onKeyUp={(e) => {
                if (e.key.startsWith("Arrow")) host.commit(`${label} point`);
              }}
            />
          );
        })}
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Colour wheel

type WheelVal = { h: number; s: number; l?: number };

export function ColorWheelView({ props }: R) {
  const target = targetOf(props.value);
  const field = useStateField<WheelVal>("wheel", props.value);
  const { host, style, spot, sweep } = useCtl(target);
  const v: WheelVal = field.value && typeof field.value === "object" ? field.value : { h: 0, s: 0, l: 0 };
  const h = num(v.h, 0);
  const s = clamp(num(v.s, 0), 0, 1);
  const l = clamp(num(v.l, 0), -1, 1);
  const shownS = useSweep(s, 0, sweep, spot && !host.reducedMotion);
  const disc = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const label = String(props.label ?? "");
  const write = (nh: number, ns: number, nl = l) => field.setValue({ h: Math.round(((nh % 360) + 360) % 360), s: Number(clamp(ns, 0, 1).toFixed(3)), l: Number(nl.toFixed(3)) });
  const fromEvent = (e: { clientX: number; clientY: number }) => {
    const r = disc.current!.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    write((Math.atan2(x, -y) * 180) / Math.PI, Math.hypot(x, y) * 2);
  };
  const a = (h * Math.PI) / 180;
  const px = 50 + Math.sin(a) * shownS * 50;
  const py = 50 - Math.cos(a) * shownS * 50;
  const text = `${Math.round(h)}° · ${shownS.toFixed(2)}`;
  return (
    <div className="wheel ctl" data-spot={spot || undefined} style={style}>
      <div
        ref={disc}
        className="wheel-disc"
        role="slider"
        tabIndex={0}
        aria-label={`${label} colour: arrows left and right change hue, up and down change strength`}
        aria-valuemin={0}
        aria-valuemax={1}
        aria-valuenow={Number(s.toFixed(2))}
        aria-valuetext={`hue ${Math.round(h)} degrees, strength ${s.toFixed(2)}`}
        onPointerDown={(e) => {
          disc.current!.setPointerCapture(e.pointerId);
          dragging.current = true;
          fromEvent(e);
        }}
        onPointerMove={(e) => dragging.current && fromEvent(e)}
        onPointerUp={() => {
          if (dragging.current) host.commit(`${label} ${text}`);
          dragging.current = false;
        }}
        onDoubleClick={() => {
          const d = target ? (host.defaults[target] as WheelVal | undefined) : undefined;
          if (d) write(d.h, d.s, d.l ?? 0);
        }}
        onKeyDown={(e) => {
          const k = e.key;
          if (k === "ArrowLeft") write(h - 3, s);
          else if (k === "ArrowRight") write(h + 3, s);
          else if (k === "ArrowUp") write(h, s + 0.02);
          else if (k === "ArrowDown") write(h, s - 0.02);
          else return;
          e.preventDefault();
        }}
        onKeyUp={(e) => e.key.startsWith("Arrow") && host.commit(`${label} ${text}`)}
      >
        <span className="wheel-puck" style={{ left: `${px}%`, top: `${py}%`, background: `hsl(${h} ${Math.round(s * 90)}% ${55 + l * 20}%)` }} />
      </div>
      {props.lum ? (
        <input
          className="wheel-lum"
          type="range"
          min={-1}
          max={1}
          step={0.01}
          value={l}
          aria-label={`${label} luminance`}
          onChange={(e) => write(h, s, Number(e.target.value))}
          onPointerUp={() => host.commit(`${label} luminance`)}
        />
      ) : null}
      <span className="ctl-label">{label}</span>
      <span className="ctl-value">{text}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Choices

export function SwatchView({ props }: R) {
  const target = targetOf(props.value);
  const field = useStateField<string>("swatch", props.value);
  const { host, style, spot } = useCtl(target);
  const options: string[] = Array.isArray(props.options) ? props.options.filter((o: unknown) => typeof o === "string") : [];
  const label = String(props.label ?? "");
  return (
    <div className="swatch ctl" data-spot={spot || undefined} style={style}>
      <span className="ctl-label">{label}</span>
      <div className="swatch-chips" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={String(field.value).toLowerCase() === o.toLowerCase()}
            aria-label={o}
            className="chip"
            style={{ background: o }}
            onClick={() => {
              field.setValue(o);
              host.commit(`${label} ${o}`);
            }}
          />
        ))}
      </div>
    </div>
  );
}

export function ToggleView({ props }: R) {
  const target = targetOf(props.value);
  const field = useStateField<boolean>("toggle", props.value);
  const { host, style, spot } = useCtl(target);
  const on = !!field.value;
  const label = String(props.label ?? "");
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className="toggle ctl"
      data-spot={spot || undefined}
      style={style}
      onClick={() => {
        field.setValue(!on);
        host.commit(`${label} ${on ? "off" : "on"}`);
      }}
    >
      <span className="toggle-lamp" aria-hidden />
      <span className="ctl-label">{label}</span>
    </button>
  );
}

export function SegmentedView({ props }: R) {
  const target = targetOf(props.value);
  const field = useStateField<string>("segmented", props.value);
  const { host, style, spot } = useCtl(target);
  const options: string[] = Array.isArray(props.options) ? props.options.map(String) : [];
  const label = String(props.label ?? "");
  return (
    <div className="seg ctl" data-spot={spot || undefined} style={style}>
      <span className="ctl-label">{label}</span>
      <div className="seg-track" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={field.value === o}
            onClick={() => {
              field.setValue(o);
              host.commit(`${label} ${o}`);
            }}
          >
            {o}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Before / after + histogram

export function BeforeAfterView({ props }: R) {
  const field = useStateField<number>("wipe", props.value);
  const { host, style } = useCtl(null);
  const v = clamp(num(field.value, 0), 0, 1);
  const setter = useRef(field.setValue);
  setter.current = field.setValue;
  useEffect(() => {
    host.registerWipe((x) => setter.current(x));
    return () => host.registerWipe(null);
  }, [host]);
  useEffect(() => host.setWipe(v), [host, v]);
  return (
    <div className="ba ctl" style={style}>
      <div className="fader-head">
        <span className="ctl-label">{props.label ? String(props.label) : "Before / after"}</span>
        <span className="ctl-value">{v === 0 ? "After" : v >= 1 ? "Before" : `${Math.round(v * 100)}%`}</span>
      </div>
      <div className="ba-rail">
        <span aria-hidden>After</span>
        <input type="range" min={0} max={1} step={0.005} value={v} aria-label="Before and after wipe" onChange={(e) => field.setValue(Number(e.target.value))} />
        <span aria-hidden>Before</span>
      </div>
      <p className="ba-hint">
        Drag on the photo, or hold <kbd>\</kbd>
      </p>
    </div>
  );
}

export function HistogramView({ props }: R) {
  const stats = useStats();
  const ref = useRef<HTMLCanvasElement>(null);
  const { style } = useCtl(null);
  const mode = props.mode === "luma" ? "luma" : "rgb";
  useEffect(() => {
    const c = ref.current;
    if (!c || !stats) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth * dpr;
    const h = c.clientHeight * dpr;
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, w, h);
    const series: [number[], string][] =
      mode === "luma"
        ? [[stats.hist.l, "rgba(239,233,228,0.75)"]]
        : [
            [stats.hist.r, "rgba(255,70,55,0.7)"],
            [stats.hist.g, "rgba(80,210,110,0.6)"],
            [stats.hist.b, "rgba(80,140,255,0.7)"],
          ];
    const peak = Math.max(1, ...series.flatMap(([s]) => s.slice(1, -1)));
    ctx.globalCompositeOperation = "lighter";
    for (const [s, color] of series) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, h);
      s.forEach((n, i) => ctx.lineTo(((i + 0.5) / s.length) * w, h - Math.min(1, Math.sqrt(n / peak)) * h * 0.94));
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();
    }
  }, [stats, mode]);
  return (
    <div className="histo ctl" style={style}>
      <canvas ref={ref} aria-label="Histogram of the edited photo" role="img" />
      {stats && (
        <div className="histo-clip">
          <span data-on={stats.clipLow > 0.01 || undefined}>Shadows clipped {(stats.clipLow * 100).toFixed(1)}%</span>
          <span data-on={stats.clipHigh > 0.01 || undefined}>Highlights clipped {(stats.clipHigh * 100).toFixed(1)}%</span>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Text

export function TextView({ props }: R) {
  const { style } = useCtl(null);
  if (props.content === null || props.content === undefined || props.content === "") return null;
  return (
    <p className="txt ctl" data-tone={props.tone ?? "body"} style={style}>
      {String(props.content)}
    </p>
  );
}

export function TagView({ props }: R) {
  return (
    <span className="tag" data-tone={props.tone ?? "default"}>
      {String(props.label ?? "")}
    </span>
  );
}

export function ButtonView({ props }: R): ReactNode {
  const trigger = useTriggerAction();
  const [busy, setBusy] = useState(false);
  const { style } = useCtl(null);
  return (
    <button
      type="button"
      className="btn ctl"
      data-variant={props.variant ?? "secondary"}
      disabled={busy}
      style={style}
      onClick={async () => {
        setBusy(true);
        try {
          await trigger(String(props.label), undefined, props.action as never);
        } finally {
          setBusy(false);
        }
      }}
    >
      {props.label}
    </button>
  );
}
