import { describe, expect, it } from "vitest";
import { bindFocus, evaluateProgram, fallbackRack, guardProgram, stateTargets } from "../src/rack/program";

const BLUR = `root = Rack("Face", "Sharp face, soft background.", recipe, [focus])
$amount = 0.6
recipe = [{op: "exposure", ev: 0.2}, {op: "blur", amount: $amount, x: 0.42, size: 0.3}]
focus = Section("Focus", [Knob("Blur", $amount, 0, 1)])`;

describe("state targets and the draggable focus", () => {
  it("knows which recipe parameter each $state moves", () => {
    const t = stateTargets(fallbackRack());
    expect(t.$shadows).toMatchObject([{ op: "tone", key: "shadows" }]);
    expect(t.$exposure).toMatchObject([{ op: "exposure", key: "ev" }]);
    expect(t.$temp).toMatchObject([{ op: "wb", key: "temp" }]);
  });

  it("binds the blur centre to $focusX / $focusY and keeps the program valid", () => {
    const p = bindFocus(BLUR);
    expect(p).toMatch(/\$focusX = 0\.42/);
    expect(p).toMatch(/\$focusY = 0\.45/);
    expect(guardProgram(p).problems).toEqual([]);
    const blur = evaluateProgram(p, { $focusX: 0.7, $focusY: 0.3 }).ops.find((o) => o.op === "blur")!;
    expect(blur.params.x).toBe(0.7);
    expect(blur.params.y).toBe(0.3);
    expect(stateTargets(p).$focusX).toMatchObject([{ op: "blur", key: "x" }]);
    // idempotent, and a program without blur is untouched
    expect(bindFocus(p)).toBe(p);
    expect(bindFocus(fallbackRack())).toBe(fallbackRack());
  });
});
