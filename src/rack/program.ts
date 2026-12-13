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
  if (e.controls.filter((c) => c.component !== "BeforeAfter").length === 0) problems.push("The rack has no controls bound to the recipe.");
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
