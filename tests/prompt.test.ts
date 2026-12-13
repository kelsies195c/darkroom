import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildSystemPrompt, EXAMPLES, NO_FILL_RULE, OP_CATALOG } from "../src/rack/prompt";
import { guardProgram } from "../src/rack/program";
import { OP_NAMES } from "../src/engine/ops";

describe("system prompt", () => {
  it("the committed prompts are what the library generates (run `npm run prompt` after changing it)", () => {
    expect(readFileSync("docs/system-prompt.md", "utf8")).toBe(buildSystemPrompt({ edit: false }));
    expect(readFileSync("docs/system-prompt-edit.md", "utf8")).toBe(buildSystemPrompt({ edit: true }));
  });

  it("without a local GPU the prompt rules out fills; with one it doesn't", () => {
    expect(buildSystemPrompt({ edit: false, fill: false })).toContain(NO_FILL_RULE);
    expect(buildSystemPrompt({ edit: true, fill: false })).toContain(NO_FILL_RULE);
    expect(buildSystemPrompt({ edit: false })).not.toContain(NO_FILL_RULE);
  });

  it("lists every op and every component", () => {
    for (const op of OP_NAMES) expect(OP_CATALOG).toContain(`- ${op}:`);
    const p = buildSystemPrompt({ edit: false });
    for (const c of ["Rack(", "Knob(", "Slider(", "Curve(", "ColorWheel(", "Swatch(", "Toggle(", "Segmented(", "BeforeAfter(", "Histogram("]) expect(p).toContain(c);
  });

  it("every worked example passes the guard", () => {
    for (const e of EXAMPLES) expect(guardProgram(e.split("\n").slice(1).join("\n")).problems).toEqual([]);
  });

  it("the examples are visibly different racks", () => {
    const parts = EXAMPLES.map((e) => new Set([...e.matchAll(/\b(Knob|Slider|Curve|ColorWheel|Swatch|Toggle|Segmented|Histogram)\(/g)].map((m) => m[1])));
    expect(parts[1].has("ColorWheel") && !parts[0].has("ColorWheel")).toBe(true);
    expect(parts[0].has("Curve") && !parts[1].has("Curve")).toBe(true);
  });
});
