import { describe, expect, it } from "vitest";
import { normalizeRecipe, recipeToJSON } from "../src/engine/ops";
import { bakeState, evaluateProgram, fallbackRack, guardProgram } from "../src/rack/program";

const GOOD = `root = Rack("90s Film", "Warm stock, lifted blacks", recipe, [film, compare])
$grain = 0.35
$warmth = 0.5
$fade = 0.25
$wipe = 0
recipe = [{op: "wb", temp: $warmth * 40}, {op: "fade", amount: $fade}, {op: "grain", amount: $grain, size: 1.4}]
film = Section("Film", [Row([Knob("Grain", $grain, 0, 1), Knob("Warmth", $warmth, 0, 1), Knob("Fade", $fade, 0, 1)])])
compare = Section("Compare", [BeforeAfter($wipe)])`;

describe("recipe guard", () => {
  it("accepts a well-formed rack", () => {
    const g = guardProgram(GOOD);
    expect(g.problems).toEqual([]);
    expect(g.fatal).toBeNull();
    expect(g.evaluated.ops.map((o) => o.op)).toEqual(["wb", "fade", "grain"]);
    expect(g.evaluated.ops[0].params.temp).toBe(20);
  });

  it("flags unknown ops, unknown params and out-of-range values", () => {
    const problems: string[] = [];
    const ops = normalizeRecipe([{ op: "sparkle" }, { op: "grain", amount: 3, wobble: 1 }, { op: "hsl", band: "teal" }], problems);
    expect(ops.map((o) => o.op)).toEqual(["grain", "hsl"]);
    expect(ops[0].params.amount).toBe(1); // clamped
    expect(problems.join("\n")).toMatch(/unknown op "sparkle"/);
    expect(problems.join("\n")).toMatch(/outside 0..1/);
    expect(problems.join("\n")).toMatch(/unknown parameter "wobble"/);
    expect(problems.join("\n")).toMatch(/"teal" is not one of/);
  });

  it("flags a control that is not wired to the recipe", () => {
    const g = guardProgram(GOOD.replace('Knob("Fade", $fade, 0, 1)', 'Knob("Fade", $fade, 0, 1), Knob("Glow", $glow, 0, 1)').replace("$wipe = 0", "$wipe = 0\n$glow = 0.2"));
    expect(g.problems.some((p) => /Glow.*does nothing/.test(p))).toBe(true);
  });

  it("flags undeclared states and literal bindings", () => {
    const g = guardProgram(GOOD.replace("$fade = 0.25\n", "").replace('Knob("Warmth", $warmth, 0, 1)', 'Knob("Warmth", 0.5, 0, 1)'));
    expect(g.problems.some((p) => /\$fade .* never declared/.test(p))).toBe(true);
    expect(g.problems.some((p) => /Warmth.*must bind a \$state/.test(p))).toBe(true);
  });

  it("is fatal without a recipe or a Rack root", () => {
    expect(guardProgram("").fatal).not.toBeNull();
    expect(guardProgram('root = Section("x", [])').fatal).not.toBeNull();
    expect(guardProgram('root = Rack("x", "y", recipe, [])\nrecipe = [{op: "nope"}]').fatal).not.toBeNull();
  });

  it("the fallback rack always passes", () => {
    const g = guardProgram(fallbackRack({ ev: 0.7, temp: -40 }));
    expect(g.problems).toEqual([]);
    expect(g.evaluated.ops[0].params.ev).toBe(0.7);
  });

  it("bakes current knob positions back into the program", () => {
    const baked = bakeState(GOOD, { $grain: 0.8, $fade: 0.1 });
    const e = evaluateProgram(baked);
    expect(e.state.$grain).toBe(0.8);
    expect(e.ops.find((o) => o.op === "fade")!.params.amount).toBe(0.1);
    expect(recipeToJSON(e.ops)[2]).toEqual({ op: "grain", amount: 0.8, size: 1.4 });
  });
});
