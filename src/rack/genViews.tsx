"use client";

// Views of the content-edit parts: each finds its generative layer through the $state it binds (the studio's
// GenManager runs the layer; these only show it and steer it).

import { type ComponentRenderProps, useStateField } from "@openuidev/react-lang";
import { type CSSProperties, useState, useSyncExternalStore } from "react";
import type { LayerState, Snapshot } from "@/gen/manager";
import { useHost } from "./host";

type R = ComponentRenderProps<Record<string, any>>;
type Binding = { __reactive?: string; target?: string } | undefined;
const targetOf = (v: unknown) => ((v as Binding)?.__reactive === "assign" ? (v as Binding)!.target ?? null : null);
const EMPTY: Snapshot = { layers: [], quota: null, consent: false, context: "", busy: false };
const noSub = () => () => {};

function useGen() {
  const host = useHost();
  const g = host.gen;
  const snap = useSyncExternalStore(g ? g.subscribe : noSub, g ? g.snapshot : () => EMPTY, () => EMPTY);
  return { host, g, snap };
}
/** the layer whose gen op uses this $state */
function useLayer(value: unknown): { layer: LayerState | null; target: string | null } & ReturnType<typeof useGen> {
  const ctx = useGen();
  const target = targetOf(value);
  const t = target ? ctx.host.targets[target]?.find((x) => x.op === "gen") : undefined;
  const layer = t ? (ctx.snap.layers.find((l) => l.spec.i === t.i) ?? null) : null;
  return { ...ctx, layer, target };
}
function useIndex() {
  const host = useHost();
  const [i] = useState(() => host.nextIndex());
  return { "--i": i } as CSSProperties;
}

const SOURCE: Record<string, string> = {
  device: "On your device · 0 uploads",
  "workers-ai": "FLUX.2 klein · Workers AI",
  local: "FLUX.2 klein · same model, run locally",
  prepared: "Prepared earlier with the same model",
};

function Status({ layer }: { layer: LayerState }) {
  if (layer.status === "working") return <span className="gen-st" data-busy>{layer.progress ?? "Working…"}</span>;
  if (layer.status === "error") return <span className="gen-st" data-err role="alert">{layer.error}</span>;
  if (layer.status === "needs-selection") return <span className="gen-st" data-err>{layer.error}</span>;
  if (layer.status === "needs-consent") return <span className="gen-st">Waiting for your OK to send a crop.</span>;
  if (layer.status === "done" && layer.source)
    return (
      <span className="gen-st" data-src={layer.source}>
        {SOURCE[layer.source]}
        {layer.ms ? ` · ${(layer.ms / 1000).toFixed(1)} s` : ""}
      </span>
    );
  return <span className="gen-st">Queued</span>;
}

export function GenLayerView({ props }: R) {
  const { host, layer } = useLayer(props.value);
  const seed = useStateField<number>("seed", props.value);
  const prompt = useStateField<string>("prompt", props.prompt);
  const [draft, setDraft] = useState<string | null>(null);
  const style = useIndex();
  const label = String(props.label ?? "Layer");
  const kind = layer?.spec.kind ?? "fill";
  return (
    <div className="gen-card ctl" style={style} data-status={layer?.status}>
      <div className="gen-thumb" aria-hidden>
        {layer?.thumb ? <img src={layer.thumb} alt="" /> : <span className="gen-thumb-ph" data-busy={layer?.status === "working" || undefined} />}
      </div>
      <div className="gen-body">
        <div className="gen-head">
          <span className="ctl-label">{label}</span>
          <span className="gen-kind">{kind === "remove" ? "Removal" : "Generative fill"}</span>
        </div>
        {props.prompt !== undefined && kind === "fill" ? (
          <form
            className="gen-prompt"
            onSubmit={(e) => {
              e.preventDefault();
              if (draft !== null && draft.trim() && draft !== prompt.value) {
                prompt.setValue(draft.trim());
                host.commit(`${label}: ${draft.trim()}`);
              }
              setDraft(null);
            }}
          >
            <input aria-label={`${label} prompt`} value={draft ?? String(prompt.value ?? "")} onChange={(e) => setDraft(e.target.value)} onBlur={(e) => e.currentTarget.form?.requestSubmit()} maxLength={300} />
          </form>
        ) : null}
        {layer ? <Status layer={layer} /> : <span className="gen-st">Waiting for the photo…</span>}
        <div className="gen-actions">
          {kind === "fill" && (
            <button
              type="button"
              className="gen-btn"
              disabled={layer?.status === "working"}
              onClick={() => {
                const next = (Number(seed.value) || 1) + 1;
                seed.setValue(next);
                host.commit(`${label}: reroll`);
              }}
            >
              Reroll
            </button>
          )}
          {layer?.status === "needs-selection" && (
            <button type="button" className="gen-btn" onClick={() => host.brush(layer.spec.i)}>
              Paint
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function MaskPickerView({ props }: R) {
  const { host, g, layer } = useLayer(props.value);
  const field = useStateField<string>("mask", props.value);
  const style = useIndex();
  const label = String(props.label ?? "Area");
  const word = String(field.value ?? "");
  return (
    <div className="mask-picker ctl" style={style}>
      <div className="gen-head">
        <span className="ctl-label">{label}</span>
        <span className="mask-word">{layer?.brushed ? "your selection" : word}</span>
      </div>
      <div className="mask-chips" role="group" aria-label={`${label}: areas found`}>
        {(layer?.chips ?? []).map((c, n) => (
          <button
            key={c.id}
            type="button"
            className="mask-chip"
            aria-pressed={c.picked}
            disabled={!g || layer?.brushed}
            onClick={() => {
              if (!g || !layer) return;
              g.pick(layer.spec.i, c.id);
              host.commit(`${label}: ${c.picked ? "skip" : "include"} ${c.word} ${n + 1}`);
            }}
          >
            {c.word} {layer && layer.chips.length > 1 ? n + 1 : ""}
            <span className="mask-area">{Math.max(1, Math.round(c.area * 100))}%</span>
          </button>
        ))}
        {layer && (
          <button type="button" className="mask-chip" data-brush onClick={() => host.brush(layer.spec.i)}>
            {layer.brushed ? "Edit selection" : "Paint"}
          </button>
        )}
        {layer?.brushed && g && (
          <button
            type="button"
            className="mask-chip"
            onClick={() => {
              g.useBrush(layer.spec.i, null);
              host.commit(`${label}: back to “${word}”`);
            }}
          >
            Use “{word}”
          </button>
        )}
      </div>
      <span className="gen-note">{layer?.spec.kind === "fill" ? "Found on your device; only a crop around it is sent." : "Found and removed on your device."}</span>
    </div>
  );
}

export function VariationsView({ props }: R) {
  const { host, g, layer } = useLayer(props.value);
  const seed = useStateField<number>("seed", props.value);
  const style = useIndex();
  const count = Math.max(2, Math.min(4, Number(props.count) || 3));
  const label = String(props.label ?? "Versions");
  const cur = Number(seed.value) || 1;
  const list = layer?.variations ?? [];
  return (
    <div className="variations ctl" style={style}>
      <div className="gen-head">
        <span className="ctl-label">{label}</span>
        {!list.length && (
          <button
            type="button"
            className="gen-btn"
            disabled={!g || !layer || layer.status !== "done"}
            onClick={() => g && layer && void g.variations(layer.spec.i, [cur, ...Array.from({ length: count - 1 }, (_, k) => cur + 101 + k)])}
          >
            Make {count} ({count - 1} more edits)
          </button>
        )}
      </div>
      {list.length > 0 && (
        <div className="var-grid" role="radiogroup" aria-label={label}>
          {list.map((v) => (
            <button
              key={v.seed}
              type="button"
              role="radio"
              aria-checked={v.seed === cur}
              className="var-cell"
              disabled={v.status !== "done"}
              onClick={() => {
                seed.setValue(v.seed);
                host.commit(`${label}: version ${list.indexOf(v) + 1}`);
              }}
            >
              {v.thumb ? <img src={v.thumb} alt={`Version ${list.indexOf(v) + 1}`} /> : <span className="gen-thumb-ph" data-busy={v.status === "waiting" || undefined} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function StrengthView({ props }: R) {
  const field = useStateField<number>("strength", props.value);
  const host = useHost();
  const style = useIndex();
  const label = String(props.label ?? "Strength");
  const v = Math.min(1, Math.max(0, Number(field.value ?? 1)));
  return (
    <label className="strength ctl" style={style}>
      <span className="gen-head">
        <span className="ctl-label">{label}</span>
        <span className="mask-word">{Math.round(v * 100)}%</span>
      </span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={v}
        onChange={(e) => field.setValue(Number(e.target.value))}
        onPointerUp={() => host.commit(`${label} ${Math.round(v * 100)}%`)}
        onKeyUp={() => host.commit(`${label} ${Math.round(v * 100)}%`)}
        aria-valuetext={`${Math.round(v * 100)}% of the edit`}
      />
      <span className="strength-ends" aria-hidden>
        <span>Original</span>
        <span>Edit</span>
      </span>
    </label>
  );
}

export function QuotaMeterView() {
  const { snap } = useGen();
  const style = useIndex();
  const q = snap.quota;
  const text = !q
    ? "Checking today's edits…"
    : !q.provider
      ? "Generative fill isn't set up on this server: prepared results only."
      : q.provider === "local"
        ? "Image model running locally: no daily limit"
        : `≈ ${q.mine} edits left today`;
  const share = q && q.provider === "cloudflare" ? Math.min(1, q.mine / 15) : 1;
  return (
    <div className="quota ctl" style={style} role="status">
      <span className="quota-bar" aria-hidden>
        <span style={{ width: `${share * 100}%` }} />
      </span>
      <span className="gen-note">{text}</span>
    </div>
  );
}

export function ConsentNoteView() {
  const { g, snap } = useGen();
  const style = useIndex();
  const fills = snap.layers.filter((l) => l.spec.kind === "fill");
  const needs = fills.some((l) => l.status === "needs-consent");
  if (!fills.length)
    return (
      <p className="consent ctl" style={style} data-local>
        <span className="consent-dot" aria-hidden /> On your device. 0 uploads.
      </p>
    );
  return (
    <div className="consent ctl" style={style} data-ask={needs || undefined}>
      <p>
        <span className="consent-dot" aria-hidden />
        {snap.consent ? "Fills send a crop of your photo to the image model (Cloudflare Workers AI, no data kept). Removal stays on your device." : "This edit sends a crop of your photo to Cloudflare Workers AI. Removal and looks stay on your device."}
      </p>
      {!snap.consent && g && (
        <button type="button" className="gen-btn" data-primary onClick={() => g.giveConsent()}>
          OK, send the crop
        </button>
      )}
    </div>
  );
}
