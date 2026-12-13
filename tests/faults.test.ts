import { describe, expect, it } from "vitest";
import { faultFixed, findFaults } from "../src/engine/faults";
import { computeStats } from "../src/engine/stats";

type Px = (x: number, y: number) => [number, number, number];
function img(fn: Px, w = 80, h = 60) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...fn(x / w, y / h), 255], (y * w + x) * 4);
  return { w, h, data };
}
const check = (fn: Px) => {
  const i = img(fn);
  return { i, s: computeStats(i) };
};

describe("fault pins", () => {
  it("pins a dark, orange room and clears the pins once it is fixed", () => {
    const { i, s } = check((x, y) => [70 + 15 * x, 46 + 8 * y, 30]);
    const faults = findFaults(i, s);
    const kinds = faults.map((f) => f.kind);
    expect(kinds).toContain("dark");
    expect(kinds).toContain("cast");
    expect(faults.find((f) => f.kind === "cast")!.label).toMatch(/Orange/);
    // still dark and orange: nothing is fixed
    for (const f of faults) expect(faultFixed(f, i, s)).toBe(false);
    // brightened, neutral and with some contrast: all fixed
    const fixed = check((x) => [30 + 200 * x, 30 + 200 * x, 30 + 200 * x]);
    for (const f of faults) expect(faultFixed(f, fixed.i, fixed.s)).toBe(true);
  });

  it("pins blown highlights where they are, and only that region decides", () => {
    // a white sky over a mid-grey street
    const { i, s } = check((_x, y) => (y < 0.3 ? [255, 255, 255] : [110, 110, 110]));
    const hi = findFaults(i, s).find((f) => f.kind === "highlights")!;
    expect(hi).toBeTruthy();
    expect(hi.y).toBeLessThan(0.3);
    expect(hi.fix).toMatch(/highlights/);
    const pulled = check((_x, y) => (y < 0.3 ? [228, 228, 228] : [110, 110, 110]));
    expect(faultFixed(hi, pulled.i, pulled.s)).toBe(true);
  });

  it("does not call a blue sea and sky a colour cast", () => {
    const { i, s } = check((x, y) => [60 + 60 * y, 120 + 60 * x, 200]);
    expect(findFaults(i, s).map((f) => f.kind)).not.toContain("cast");
  });

  it("finds nothing on a well exposed, neutral photo", () => {
    const { i, s } = check((x, y) => {
      const v = 40 + 180 * ((x + y) / 2);
      return [v, v, v];
    });
    expect(findFaults(i, s)).toEqual([]);
  });
});
