"use client";

// The real OpenUI Lang program behind the rack, with the live knob values baked in (updates as you drag).

import { type ReactNode, useMemo, useSyncExternalStore } from "react";
import { bakeState } from "@/rack/program";

type Store = { get(): Record<string, unknown>; subscribe(f: () => void): () => void };

const TOKEN = /("(?:[^"\\]|\\.)*")|(\$[A-Za-z_]\w*)|(\b[A-Z][A-Za-z]*(?=\())|(-?\b\d+(?:\.\d+)?\b)|(^[a-z_]\w*(?=\s*=))/gm;

function highlight(line: string) {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of line.matchAll(TOKEN)) {
    if (m.index! > last) out.push(line.slice(last, m.index));
    const cls = m[1] ? "s" : m[2] ? "v" : m[3] ? "c" : m[4] ? "n" : "id";
    out.push(
      <span key={m.index} className={`tk-${cls}`}>
        {m[0]}
      </span>,
    );
    last = m.index! + m[0].length;
  }
  out.push(line.slice(last));
  return out;
}

export function ProgramView({ program, store }: { program: string; store: Store }) {
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  const baked = useMemo(() => bakeState(program, state), [program, state]);
  const lines = baked.split("\n");
  return (
    <div className="program">
      <p className="program-note">This is the program the model wrote, in OpenUI Lang. Each <span className="tk-v">$state</span> is bound to a control and read by the recipe; the values update as you turn knobs.</p>
      <pre aria-label="OpenUI Lang program">
        {lines.map((l, i) => (
          <code key={i} data-state={/^\s*\$/.test(l) || undefined}>
            {highlight(l)}
            {"\n"}
          </code>
        ))}
      </pre>
    </div>
  );
}
