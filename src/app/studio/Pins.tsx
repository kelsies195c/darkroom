"use client";

// Fault pins on the photo. Each one names a problem where it is; clicking it asks for just that fix. Every edited
// frame re-checks them, so a pin turns green while you turn the knob that fixes it.

import { useSyncExternalStore } from "react";
import { type Fault, faultFixed } from "@/engine/faults";
import type { Img } from "@/engine/cpu";
import type { ImageStats } from "@/engine/stats";

type Props = {
  faults: Fault[];
  edited: () => { img: Img; stats: ImageStats } | null;
  subscribe: (f: () => void) => () => void;
  show: boolean;
  hidden: boolean;
  busy: boolean;
  onToggle: () => void;
  onFix: (f: Fault) => void;
};

export function Pins({ faults, edited, subscribe, show, hidden, busy, onToggle, onFix }: Props) {
  // a string snapshot ("01") keeps useSyncExternalStore stable between frames that change nothing
  const fixed = useSyncExternalStore(
    subscribe,
    () => {
      const e = edited();
      return faults.map((f) => (e && faultFixed(f, e.img, e.stats) ? "1" : "0")).join("");
    },
    () => "",
  );
  if (!faults.length) return null;
  const left = faults.filter((_, i) => fixed[i] !== "1").length;
  return (
    <>
      {show && !hidden && (
        <ul className="pins" aria-label="Problems found in this photo">
          {faults.map((f, i) => {
            const ok = fixed[i] === "1";
            return (
              <li key={f.kind} className="pin" data-ok={ok || undefined} data-flip={f.x > 0.68 || undefined} style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%` }}>
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => !ok && onFix(f)}
                  disabled={busy}
                  aria-label={ok ? `${f.label}: fixed` : `${f.label}: fix it (asks the model to “${f.fix}”)`}
                  title={ok ? "Fixed" : `Fix it: “${f.fix}”`}
                >
                  <span className="pin-dot" aria-hidden>
                    {ok ? "✓" : "!"}
                  </span>
                  <span className="pin-l">{f.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <button type="button" className="pins-toggle" data-ok={left === 0 || undefined} onClick={onToggle} aria-pressed={show} title="Show or hide the problem pins (P)">
        {left === 0 ? "All fixed" : `${left} to fix`} <span className="muted">{show ? "Hide" : "Show"}</span>
      </button>
    </>
  );
}
