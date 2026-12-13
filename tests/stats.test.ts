import { describe, expect, it } from "vitest";
import { computeStats, contextText } from "../src/engine/stats";

function solid(r: number, g: number, b: number, w = 32, h = 20) {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([r, g, b, 255], i * 4);
  return { w, h, data };
}

describe("image context", () => {
  it("reads a dark, orange indoor shot as dark and warm, and suggests the fix", () => {
    const s = computeStats(solid(110, 62, 28));
    expect(s.meanL).toBeLessThan(0.3);
    expect(s.cast).toMatch(/orange/);
    expect(s.suggest.ev).toBeGreaterThan(0.3);
    expect(s.suggest.temp).toBeLessThan(-30);
    const text = contextText(s);
    expect(text).toMatch(/dark/);
    expect(text).toMatch(/32x20 horizontal frame/);
  });

  it("reads neutral grey as neutral", () => {
    const s = computeStats(solid(128, 128, 128));
    expect(s.cast).toBe("neutral");
    expect(Math.abs(s.suggest.temp)).toBeLessThan(3);
    expect(s.dominant[0].hex).toBe("#808080");
  });
});
