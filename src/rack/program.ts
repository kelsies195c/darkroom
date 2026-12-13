// Program helpers: pull the program out of a reply, evaluate its recipe without React, guard it (known ops,
// ranges, every control wired to the recipe), bake live values back into it, and the safe fallback rack.

import {
  createLibrary,
  createParser,
  createStore,
  defineComponent,
  enrichErrors,
  evaluateElementProps,
  mergeStatements,
  type ElementNode,
} from "@openuidev/lang-core";
import { normalizeRecipe, type Op } from "@/engine/ops";
import { ACTIONS, COMPONENT_DEFS, COMPONENT_GROUPS, ROOT } from "./defs";

/** The library without views: for the prompt, the parser and the guard (server and tests). */
export const dataLibrary = createLibrary({
  components: Object.entries(COMPONENT_DEFS).map(([name, d]) => defineComponent({ name, description: d.description, props: d.props as never, component: () => null })),
  componentGroups: COMPONENT_GROUPS,
  actions: ACTIONS,
  root: ROOT,
});
export const SCHEMA = dataLibrary.toJSONSchema();
export const COMPONENT_NAMES = Object.keys(COMPONENT_DEFS);
const CONTROLS = new Set(["Knob", "Slider", "Curve", "ColorWheel", "Swatch", "Toggle", "Segmented", "BeforeAfter"]);

export const STREAM_ERROR = "#darkroom-error ";

/** The program part of a model reply: fenced code if any, else everything from the first statement. */
export function extractProgram(raw: string): string {
  const text = raw.split(STREAM_ERROR)[0];
  const fence = text.match(/```[a-z-]*\s*\n?([\s\S]*?)(```|$)/i);
  const body = fence && /=/.test(fence[1]) ? fence[1] : text;
  const lines = body.split("\n");
  const first = lines.findIndex((l) => /^\s*\$?[A-Za-z_][\w]*\s*=/.test(l));
  return first < 0 ? "" : lines.slice(first).join("\n").trim();
}

/** Only the statements whose line has ended (depth-0 newline): what can be merged while a patch streams. */
export function completeStatements(text: string): string {
  let depth = 0;
  let inStr: string | null = null;
  let last = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === inStr) inStr = null;
    } else if (c === '"' || c === "'") inStr = c;
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth = Math.max(0, depth - 1);
    else if (c === "\n" && depth === 0) last = i;
  }
  return last < 0 ? "" : text.slice(0, last);
}

export function safeMerge(base: string, patch: string): string {
  if (!patch.trim()) return base;
  try {
    return mergeStatements(base, patch);
  } catch {
    return base;
  }
}

export type Control = { component: string; label: string; target: string | null };

export type Evaluated = {
  ok: boolean;
  root: ElementNode | null;
  title: string;
  /** the recipe as written, evaluated with the current state */
  raw: unknown;
  ops: Op[];
  state: Record<string, unknown>;
  defaults: Record<string, unknown>;
  controls: Control[];
  parseErrors: string[];
};

function walk(node: unknown, fn: (n: ElementNode) => void) {
  if (Array.isArray(node)) node.forEach((x) => walk(x, fn));
  else if (node && typeof node === "object" && (node as ElementNode).type === "element") {
    fn(node as ElementNode);
    for (const v of Object.values((node as ElementNode).props ?? {})) walk(v, fn);
  }
}

/** Parse + evaluate: the recipe ops with the given state over the declared defaults. No React needed. */
export function evaluateProgram(program: string, state: Record<string, unknown> = {}, problems: string[] | null = null): Evaluated {
  const empty: Evaluated = { ok: false, root: null, title: "", raw: null, ops: [], state: {}, defaults: {}, controls: [], parseErrors: [] };
  let result;
  try {
    result = createParser(SCHEMA, ROOT).parse(program);
  } catch (err) {
    return { ...empty, parseErrors: [`The program could not be parsed: ${(err as Error).message}`] };
  }
  const errs = result.meta.errors.filter((e) => e.severity !== "warning");
  const enriched = enrichErrors(errs, SCHEMA, COMPONENT_NAMES);
  const parseErrors = enriched.map((e, i) => `${errs[i].statementId ? `${errs[i].statementId}: ` : ""}${e.message}${e.hint && !e.message.includes(e.hint) ? ` (${e.hint})` : ""}`);
  if (!result.root) return { ...empty, parseErrors };
  const store = createStore();
  store.initialize(result.stateDeclarations, state);
  const ev = evaluateElementProps(result.root, { ctx: { getState: (n) => store.get(n), resolveRef: () => null }, library: dataLibrary, store });
  const controls: Control[] = [];
  walk(ev, (n) => {
    if (!CONTROLS.has(n.typeName)) return;
    const v = n.props.value as { __reactive?: string; target?: string } | undefined;
    controls.push({ component: n.typeName, label: String(n.props.label ?? n.typeName), target: v?.__reactive === "assign" ? v.target! : null });
  });
  const raw = ev.props.recipe;
  return {
    ok: ev.typeName === ROOT,
    root: ev,
    title: String(ev.props.title ?? ""),
    raw,
    ops: normalizeRecipe(raw, problems),
    state: store.getSnapshot(),
    defaults: result.stateDeclarations,
    controls,
    parseErrors,
  };
}

/** A different value of the same type, to see whether the recipe depends on a $state. */
function nudge(v: unknown): unknown {
  if (typeof v === "number") return v + 0.137;
  if (typeof v === "boolean") return !v;
  if (typeof v === "string") return `${v}~`;
  if (Array.isArray(v)) return [...v, [0.5, 0.5]];
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === "number" ? x + 0.137 : x]));
  return 1;
}

export type GuardResult = { problems: string[]; fatal: string | null; evaluated: Evaluated };

/** Check a finished program. problems are worth one repair round; fatal means nothing usable rendered. */
export function guardProgram(program: string): GuardResult {
  if (!program.trim()) return { problems: ["The reply had no openui-lang statements."], fatal: "no statements", evaluated: evaluateProgram("") };
  const recipeProblems: string[] = [];
  const e = evaluateProgram(program, {}, recipeProblems);
  const problems = [...e.parseErrors];
  if (!e.root) return { problems: problems.length ? problems : ["Nothing rendered: there must be a root = Rack(...) statement."], fatal: "nothing rendered", evaluated: e };
  if (!e.ok) problems.push("The root must be root = Rack(title, note, recipe, [sections]).");
  if (!Array.isArray(e.raw) || e.ops.length === 0) problems.push('The Rack needs a recipe: a statement like recipe = [{op: "exposure", ev: $exposure}, ...] passed as its third argument.');
  problems.push(...recipeProblems);
  const base = JSON.stringify(e.raw);
  for (const c of e.controls) {
    if (!c.target) {
      problems.push(`${c.component}("${c.label}") must bind a $state, not a literal.`);
      continue;
    }
    if (e.defaults[c.target] === undefined || e.defaults[c.target] === null) problems.push(`${c.target} (used by ${c.component} "${c.label}") is never declared: add ${c.target} = <starting value>.`);
    if (c.component === "BeforeAfter") continue;
    const moved = evaluateProgram(program, { [c.target]: nudge(e.state[c.target]) });
    if (JSON.stringify(moved.raw) === base) problems.push(`${c.component}("${c.label}") does nothing: ${c.target} is not used in the recipe.`);
  }
  // a content-edit rack's controls are its gen parts (a MaskPicker for a removal), which aren't look controls
  if (!e.ops.some((o) => o.op === "gen") && e.controls.filter((c) => c.component !== "BeforeAfter").length === 0)
    problems.push("The rack has no controls bound to the recipe.");
  return { problems: [...new Set(problems)].slice(0, 10), fatal: e.ok && e.ops.length ? null : "no usable recipe", evaluated: e };
}

// ---------------------------------------------------------------------------------------------------------------
// Values back into source: follow-ups and presets carry the user's current knob positions as the defaults.

export function toLang(v: unknown): string {
  if (typeof v === "number") return String(Math.round(v * 10000) / 10000);
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "boolean" || v === null) return String(v);
  if (Array.isArray(v)) return `[${v.map(toLang).join(", ")}]`;
  if (v && typeof v === "object") return `{${Object.entries(v).map(([k, x]) => `${k}: ${toLang(x)}`).join(", ")}}`;
  return "null";
}

/** Rewrite `$x = ...` declarations with these values (one line each). */
export function bakeState(program: string, state: Record<string, unknown>): string {
  return program
    .split("\n")
    .map((line) => {
      const m = line.match(/^(\s*)(\$[A-Za-z_]\w*)\s*=/);
      return m && m[2] in state ? `${m[1]}${m[2]} = ${toLang(state[m[2]])}` : line;
    })
    .join("\n");
}

export function statementNames(program: string): string[] {
  return program
    .split("\n")
    .map((l) => l.match(/^\s*(\$?[A-Za-z_]\w*)\s*=/)?.[1])
    .filter((x): x is string => !!x);
}

/** The $states a follow-up patch re-declares: these take the new value, everything else keeps its position. */
export function patchedStates(patch: string): string[] {
  return statementNames(patch).filter((n) => n.startsWith("$"));
}

// ---------------------------------------------------------------------------------------------------------------
// The safe fallback rack: used when the model is unavailable or its program can't be repaired.

export function fallbackRack(hint: { ev?: number; temp?: number } = {}): string {
  const ev = Math.round((hint.ev ?? 0) * 100) / 100;
  const temp = Math.round(hint.temp ?? 0);
  return `root = Rack("Basic correction", "A safe starting point: exposure, white balance and tone.", recipe, [light, colour, compare])
$exposure = ${ev}
$contrast = 0.1
$shadows = 0.15
$highlights = -0.15
$temp = ${temp}
$tint = 0
$vibrance = 0.15
$wipe = 0
recipe = [{op: "exposure", ev: $exposure}, {op: "wb", temp: $temp, tint: $tint}, {op: "tone", shadows: $shadows, highlights: $highlights}, {op: "contrast", amount: $contrast}, {op: "color", vibrance: $vibrance}]
light = Section("Light", [Slider("Exposure", $exposure, -2, 2, 0.05, " EV"), Row([Knob("Contrast", $contrast, -0.5, 0.5), Knob("Shadows", $shadows, -1, 1), Knob("Highlights", $highlights, -1, 1)])])
colour = Section("Colour", [Slider("Temperature", $temp, -100, 100, 1, "", "temp"), Slider("Tint", $tint, -100, 100, 1, "", "tint"), Knob("Vibrance", $vibrance, -1, 1)])
compare = Section("Compare", [BeforeAfter($wipe), Histogram("rgb")])`;
}

/**
 * Self-heal without a model call for the model's two common slips:
 *  - a control given a literal (`Knob("Clarity", 0.2, ...)`) where the recipe holds the same literal
 *    (`{op: "clarity", amount: 0.2}`): the literal becomes a $state used by both;
 *  - a control bound to a $state that is never declared nor used, where the recipe has a literal for that part of
 *    the look (`Knob("Vignette", $vignette)` + `{op: "vignette", amount: -0.3}`): the recipe literal moves into it.
 * Only when exactly one recipe literal matches the label; anything less certain is left to the repair round.
 */
export function healLiteralControls(program: string): { program: string; healed: string[] } {
  const lines = program.split("\n");
  const ri = lines.findIndex((l) => /^recipe\s*=/.test(l));
  if (ri < 0) return { program, healed: [] };
  const taken = new Set(statementNames(program));
  const healed: string[] = [];
  const decls: string[] = [];
  const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const near = (a: string, b: string) => a.length > 2 && b.length > 2 && (a.startsWith(b.slice(0, 4)) || b.startsWith(a.slice(0, 4)));
  const CONTROL = /\b(Knob|Slider|Toggle|Segmented|Swatch)\(\s*"([^"]+)"\s*,\s*(\$\w+|-?\d+(?:\.\d+)?|true|false|"[^"]*")(?=\s*[,)])/g;
  for (let i = 0; i < lines.length; i++) {
    if (i === ri || !/^[a-zA-Z_]\w*\s*=/.test(lines[i])) continue;
    lines[i] = lines[i].replace(CONTROL, (whole, comp: string, label: string, val: string) => {
      const ref = val.startsWith("$");
      if (ref && (taken.has(val) || new RegExp(`${esc(val)}\\b`).test(lines[ri]))) return whole;
      const words = label.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2);
      // recipe literals `key: <value>` in ops whose op or key matches a word of the label
      const hits: { start: number; end: number; lit: string; key: string; byKey: boolean }[] = [];
      const valueRe = ref ? "(-?\\d+(?:\\.\\d+)?)" : `(${esc(val)})`;
      for (const m of lines[ri].matchAll(/\{[^{}]*\}/g)) {
        const op = /op:\s*"(\w+)"/.exec(m[0])?.[1] ?? "";
        for (const p of m[0].matchAll(new RegExp(`(\\w+):\\s*${valueRe}(?=\\s*[,}])`, "g"))) {
          const key = p[1].toLowerCase();
          if (key === "op") continue;
          const byKey = words.some((w) => near(w, key));
          if (!byKey && !words.some((w) => near(w, op))) continue;
          const at = m.index! + p.index! + p[0].length - p[2].length;
          hits.push({ start: at, end: at + p[2].length, lit: p[2], key, byKey });
        }
      }
      // several literals of the matching op: the one named like the label, else its amount
      const only = (xs: typeof hits) => (xs.length === 1 ? xs[0] : undefined);
      let pick = only(hits) ?? only(hits.filter((h) => h.byKey)) ?? only(hits.filter((h) => h.key === "amount"));
      if (!pick && comp === "Toggle" && (val === "true" || val === "false")) {
        // a switch with a literal: it switches the one op its label names, through that op's `on`
        const ops = [...lines[ri].matchAll(/\{\s*op:\s*"(\w+)"[^{}]*\}/g)].filter((m) => !/\bon:/.test(m[0]) && words.some((w) => near(w, m[1]) || [...m[0].matchAll(/(\w+):/g)].some((k) => k[1] !== "op" && near(w, k[1].toLowerCase()))));
        const m = ops.length === 1 ? ops[0] : undefined;
        if (m) {
          const at = m.index! + m[0].indexOf(`"${m[1]}"`) + m[1].length + 2;
          lines[ri] = `${lines[ri].slice(0, at)}, on: ${val}${lines[ri].slice(at)}`;
          const s = lines[ri].indexOf(`on: ${val}`, at) + 4;
          pick = { start: s, end: s + val.length, lit: val, key: "on", byKey: true };
        }
      }
      if (!pick) return whole;
      let name = ref ? val : `$${label.replace(/[^a-zA-Z0-9]+(.)?/g, (_s, c: string) => (c ? c.toUpperCase() : "")).replace(/^./, (c) => c.toLowerCase())}`;
      if (!/^\$[a-z]/i.test(name)) name = "$heal";
      if (!ref) for (let n = 2; taken.has(name); n++) name = name.replace(/\d*$/, String(n));
      taken.add(name);
      lines[ri] = lines[ri].slice(0, pick.start) + name + lines[ri].slice(pick.end);
      decls.push(`${name} = ${pick.lit}`);
      healed.push(`${comp}("${label}")`);
      return ref ? whole : whole.slice(0, whole.length - val.length) + name;
    });
  }
  lines.splice(ri, 0, ...decls); // new $states go right before the recipe
  return { program: lines.join("\n"), healed };
}

// ---------------------------------------------------------------------------------------------------------------
// What each $state moves, and making the blur's focus draggable on the photo.

/** a recipe parameter: the op's name, the parameter, and the op's index in the recipe */
export type Target = { op: string; key: string; i: number };

/** Which recipe parameters each $state moves, found by nudging it. Drives the section scopes and on-photo drags. */
export function stateTargets(program: string): Record<string, Target[]> {
  const e = evaluateProgram(program);
  const base = Array.isArray(e.raw) ? (e.raw as Record<string, unknown>[]) : [];
  const out: Record<string, Target[]> = {};
  for (const name of Object.keys(e.defaults)) {
    const moved = evaluateProgram(program, { [name]: nudge(e.state[name]) }).raw;
    if (!Array.isArray(moved)) continue;
    const found: Target[] = [];
    moved.forEach((m, i) => {
      const b = base[i];
      if (!m || !b || typeof m !== "object") return;
      for (const k of Object.keys(m as object))
        if (JSON.stringify((m as Record<string, unknown>)[k]) !== JSON.stringify(b[k])) found.push({ op: String(b.op), key: k, i });
    });
    if (found.length) out[name] = found;
  }
  return out;
}

/** The blur's sharp centre as $focusX / $focusY, so it can be dragged on the photo. A literal (or a missing x, y)
 *  becomes a $state; a centre the model already bound is left alone. */
export function bindFocus(program: string): string {
  const lines = program.split("\n");
  const ri = lines.findIndex((l) => /^recipe\s*=/.test(l));
  if (ri < 0) return program;
  const m = /\{\s*op:\s*"blur"[^{}]*\}/.exec(lines[ri]);
  if (!m) return program;
  let op = m[0];
  const declared = new Set(statementNames(program));
  const decls: string[] = [];
  const setDecl = (name: string, value: string) => {
    if (!declared.has(name)) return void decls.push(`${name} = ${value}`);
    const at = lines.findIndex((l) => new RegExp(`^\\${name}\\s*=`).test(l));
    if (at >= 0) lines[at] = `${name} = ${value}`;
  };
  for (const [key, name, def] of [
    ["x", "$focusX", "0.5"],
    ["y", "$focusY", "0.45"],
  ] as const) {
    const lit = new RegExp(`\\b${key}:\\s*(-?\\d+(?:\\.\\d+)?)`).exec(op);
    if (lit) {
      op = op.replace(lit[0], `${key}: ${name}`);
      setDecl(name, lit[1]);
    } else if (!new RegExp(`\\b${key}:`).test(op)) {
      op = op.replace(/\s*\}$/, `, ${key}: ${name}}`);
      setDecl(name, def);
    }
  }
  lines[ri] = lines[ri].slice(0, m.index) + op + lines[ri].slice(m.index + m[0].length);
  lines.splice(ri, 0, ...decls);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------------------------
// Saved looks and share links are pure looks: a content edit belongs to one photo, so it never travels.

const GEN_PARTS = new Set(["GenLayer", "MaskPicker", "Variations", "Strength", "ReplayNote"]);

/** remove every call `Name(...)` of the given names from a line (strings and nesting respected), with one comma */
function dropCalls(line: string, names: Set<string>): string {
  const eq = line.indexOf("=");
  let out = line;
  for (let guard = 0; guard < 40; guard++) {
    const re = /\b([A-Z]\w*)\(/g;
    let m: RegExpExecArray | null;
    let hit: [number, number] | null = null;
    while ((m = re.exec(out))) {
      if (m.index <= eq || !names.has(m[1])) continue;
      let depth = 0;
      let str: string | null = null;
      let j = m.index + m[1].length;
      for (; j < out.length; j++) {
        const c = out[j];
        if (str) {
          if (c === "\\") j++;
          else if (c === str) str = null;
        } else if (c === '"' || c === "'") str = c;
        else if (c === "(") depth++;
        else if (c === ")" && --depth === 0) break;
      }
      hit = [m.index, j + 1];
      break;
    }
    if (!hit) break;
    let [a, b] = hit;
    const after = /^\s*,\s*/.exec(out.slice(b));
    if (after) b += after[0].length;
    else {
      const before = /,\s*$/.exec(out.slice(0, a));
      if (before) a -= before[0].length;
    }
    out = out.slice(0, a) + out.slice(b);
  }
  return out;
}

/** Remove every gen op from the recipe, the parts that showed them, sections left empty, and unused $states. */
export function stripGen(program: string): string {
  let lines = program.split("\n");
  const ri = lines.findIndex((l) => /^\s*recipe\s*=/.test(l));
  if (ri >= 0) lines[ri] = lines[ri].replace(/\{\s*op:\s*"gen"(?:[^{}]|\{[^{}]*\})*\}\s*,?\s*/g, "").replace(/,\s*\]\s*$/, "]");
  // inline parts: GenLayer(...) inside a list, with its comma
  lines = lines.map((l) => dropCalls(l, GEN_PARTS));
  const removed = new Set<string>();
  for (let round = 0; round < 4; round++) {
    const before = removed.size;
    lines = lines.filter((l) => {
      const m = l.match(/^\s*([A-Za-z_]\w*)\s*=\s*([A-Z]\w*)\((.*)$/);
      if (!m || m[1] === "root") return true;
      const emptySection = m[2] === "Section" && /\[\s*\]/.test(m[3]) && !/\[\s*[^\s\]]/.test(m[3]);
      if (GEN_PARTS.has(m[2]) || emptySection) {
        removed.add(m[1]);
        return false;
      }
      return true;
    });
    // take removed statements out of child lists
    lines = lines.map((l) => {
      const eq = l.indexOf("=");
      if (eq < 0 || !removed.size) return l;
      return l.slice(0, eq + 1) + l.slice(eq + 1).replace(/\[([^[\]]*)\]/g, (all, inner: string) => {
        const items = inner.split(",").map((x) => x.trim());
        if (!items.some((x) => removed.has(x))) return all;
        return `[${items.filter((x) => x && !removed.has(x)).join(", ")}]`;
      });
    });
    if (removed.size === before) break;
  }
  // $states nothing reads any more
  const body = (name: string) => lines.filter((l) => !new RegExp(`^\\s*\\${name}\\s*=`).test(l)).join("\n");
  return lines
    .filter((l) => {
      const m = l.match(/^\s*(\$[A-Za-z_]\w*)\s*=/);
      return !m || new RegExp(`\\${m[1]}\\b`).test(body(m[1]));
    })
    .join("\n");
}
