import { describe, expect, it } from "vitest";
import { guardProgram, healLiteralControls } from "../src/rack/program";

const BROKEN = `root = Rack("Face Lift", "Brightens the subject.", recipe, [light, blur, wipe])
$exposure = 0.6
$blurAmount = 0.4
$wipe = 0
recipe = [{op: "exposure", ev: $exposure}, {op: "clarity", amount: 0.2}, {op: "blur", amount: $blurAmount, x: 0.5, y: 0.45, size: 0.4, feather: 0.6, shape: "radial"}]
light = Section("Face", [Slider("Exposure", $exposure, -0.5, 1.5, 0.05, " EV", "mono"), Knob("Clarity", 0.2, 0, 0.5, 0.05)])
blur = Section("Background", [Slider("Blur", $blurAmount, 0, 0.8, 0.05, "", "mono"), Knob("Feather", 0.6, 0.3, 1, 0.05), Knob("Spread", 0.5, 0, 1)])
wipe = Section("Compare", [BeforeAfter($wipe)])`;

describe("self-heal of literal controls", () => {
  it("binds a literal control to the one matching recipe literal, without a model call", () => {
    expect(guardProgram(BROKEN).problems.length).toBe(3);
    const { program, healed } = healLiteralControls(BROKEN);
    expect(healed).toEqual(['Knob("Clarity")', 'Knob("Feather")']);
    expect(program).toContain("$clarity = 0.2");
    expect(program).toContain('{op: "clarity", amount: $clarity}');
    expect(program).toContain("feather: $feather");
    expect(program).toContain('Knob("Feather", $feather, 0.3, 1, 0.05)');
    // "Spread" matches nothing in the recipe: left for the repair round
    expect(guardProgram(program).problems).toEqual(['Knob("Spread") must bind a $state, not a literal.']);
  });

  it("moves the recipe literal into an undeclared, unused $state", () => {
    const p = BROKEN.replace('{op: "blur"', '{op: "vignette", amount: -0.3, size: 0.6}, {op: "blur"').replace(', Knob("Spread", 0.5, 0, 1)', ', Knob("Vignette", $vignette, -1, 0)');
    const { program, healed } = healLiteralControls(p);
    expect(healed).toContain('Knob("Vignette")');
    expect(program).toContain("$vignette = -0.3");
    expect(program).toContain('{op: "vignette", amount: $vignette, size: 0.6}');
    expect(guardProgram(program).problems).toEqual([]);
  });

  it("binds a literal Toggle to the `on` of the op its label names", () => {
    const p = BROKEN.replace('{op: "blur"', '{op: "grain", amount: 0.5, roughness: 0.7}, {op: "blur"').replace(', Knob("Spread", 0.5, 0, 1)', ', Toggle("Rough", true)');
    const { program } = healLiteralControls(p);
    expect(program).toContain('{op: "grain", on: $rough, amount: 0.5, roughness: 0.7}');
    expect(program).toContain("$rough = true");
    expect(guardProgram(program).problems).toEqual([]);
  });

  it("leaves a correct program alone", () => {
    const ok = BROKEN.replace(', Knob("Spread", 0.5, 0, 1)', "");
    const once = healLiteralControls(ok).program;
    expect(guardProgram(once).problems).toEqual([]);
    expect(healLiteralControls(once)).toEqual({ program: once, healed: [] });
  });
});
