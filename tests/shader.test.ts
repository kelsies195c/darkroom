// Every op's shader math against the CPU reference, on small test images, in real WebGL2 (SwiftShader).

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { blurCPU, renderCPU, type Img } from "../src/engine/cpu";
import { normalizeRecipe } from "../src/engine/ops";
import { openEngine, PLAYWRIGHT, type Page } from "./gpu";

const W = 13;
const H = 9;

function testImage(seed: number, w = W, h = H): Img {
  // a smooth gradient + per-pixel jitter: covers shadows to highlights, all hues, and real edges
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i] = Math.round(255 * Math.min(1, (x / (w - 1)) * 0.8 + rnd() * 0.2));
      data[i + 1] = Math.round(255 * Math.min(1, (y / (h - 1)) * 0.8 + rnd() * 0.2));
      data[i + 2] = Math.round(255 * Math.min(1, ((x + y) / (w + h - 2)) * 0.6 + rnd() * 0.4));
      data[i + 3] = 255;
    }
  return { w, h, data };
}

const plain = (img: Img) => ({ w: img.w, h: img.h, data: Array.from(img.data) });

const CASES: [string, unknown[]][] = [
  ["exposure", [{ op: "exposure", ev: 0.8 }]],
  ["exposure down", [{ op: "exposure", ev: -1.4 }]],
  ["contrast", [{ op: "contrast", amount: 0.35 }]],
  ["tone", [{ op: "tone", shadows: 0.6, highlights: -0.5, blacks: -0.3, whites: 0.4 }]],
  ["wb", [{ op: "wb", temp: -40, tint: 15 }]],
  ["color", [{ op: "color", vibrance: 0.5, saturation: -0.2 }]],
  ["hsl", [{ op: "hsl", band: "blue", hue: -20, sat: 0.5, lum: -0.3 }]],
  ["hsl orange", [{ op: "hsl", band: "orange", hue: 12, sat: -0.4, lum: 0.3 }]],
  ["curve", [{ op: "curve", rgb: [[0, 0.06], [0.3, 0.24], [0.7, 0.8], [1, 0.95]], b: [[0, 0.1], [1, 0.9]] }]],
  ["split", [{ op: "split", shadows: { h: 190, s: 0.6 }, highlights: { h: 35, s: 0.4 }, balance: 0.2 }]],
  ["grade", [{ op: "grade", lift: { h: 200, s: 0.5, l: 0.1 }, gamma: { h: 40, s: 0.3, l: -0.1 }, gain: { h: 30, s: 0.4, l: 0.2 } }]],
  ["fade", [{ op: "fade", amount: 0.7 }]],
  ["bw", [{ op: "bw", red: 0.6, green: 0.3, blue: 0.1 }]],
  ["lut teal-orange", [{ op: "lut", look: "teal-orange", amount: 0.8 }]],
  ["lut kodachrome", [{ op: "lut", look: "kodachrome", amount: 1 }]],
  ["clarity", [{ op: "clarity", amount: 0.7 }]],
  ["sharpen", [{ op: "sharpen", amount: 1.2 }]],
  ["halation", [{ op: "halation", amount: 0.8, radius: 0.3, threshold: 0.4 }]],
  ["bloom", [{ op: "bloom", amount: 0.6, radius: 0.7, threshold: 0.3 }]],
  ["blur radial", [{ op: "blur", amount: 0.8, x: 0.4, y: 0.5, size: 0.2, shape: "radial" }]],
  ["blur elliptical", [{ op: "blur", amount: 0.5, size: 0.3, feather: 0.2 }]],
  ["vignette", [{ op: "vignette", amount: 0.6, size: 0.3, roundness: 1 }]],
  ["vignette bright", [{ op: "vignette", amount: -0.5 }]],
  ["grain", [{ op: "grain", amount: 0.8, size: 0.9, roughness: 0.7 }]],
  ["leak", [{ op: "leak", amount: 0.9, angle: 200, spread: 0.6, color: "#ff8844" }]],
  ["crop 1:1", [{ op: "exposure", ev: 0.3 }, { op: "crop", aspect: "1:1", x: 0.7 }]],
  ["letterbox", [{ op: "crop", aspect: "2.39:1", mode: "letterbox" }]],
  [
    "film stack (order matters)",
    [
      { op: "exposure", ev: 0.4 },
      { op: "wb", temp: 25 },
      { op: "clarity", amount: 0.4 },
      { op: "curve", rgb: [[0, 0.08], [0.5, 0.52], [1, 0.93]] },
      { op: "split", shadows: { h: 185, s: 0.3 }, highlights: { h: 40, s: 0.2 } },
      { op: "fade", amount: 0.3 },
      { op: "halation", amount: 0.5 },
      { op: "grain", amount: 0.4 },
      { op: "vignette", amount: 0.3 },
    ],
  ],
];

describe.skipIf(!PLAYWRIGHT)("shaders match the CPU reference", () => {
  let page: Page;
  let close: () => Promise<void>;
  beforeAll(async () => {
    ({ page, close } = await openEngine());
  }, 60_000);
  afterAll(async () => close?.());

  const run = (src: Img, m: Img, l: Img, recipe: unknown[], split = 0) =>
    page.evaluate(
      ([s, mm, ll, r, sp]) =>
        (window as unknown as { DR: { render: (...a: unknown[]) => { w: number; h: number; data: number[] } } }).DR.render(s, mm, ll, r, sp),
      [plain(src), plain(m), plain(l), recipe, split] as const,
    );

  it.each(CASES)("%s", async (_name, recipe) => {
    for (const seed of [1, 7]) {
      const src = testImage(seed);
      const m = blurCPU(src, 0.15, 1e9);
      const l = blurCPU(src, 0.35, 1e9);
      const gpu = await run(src, m, l, recipe);
      const cpu = renderCPU(src, m, l, normalizeRecipe(recipe));
      expect([gpu.w, gpu.h]).toEqual([cpu.w, cpu.h]);
      let max = 0;
      for (let i = 0; i < cpu.data.length; i++) max = Math.max(max, Math.abs(cpu.data[i] - gpu.data[i]));
      expect(max, `max channel error for seed ${seed}`).toBeLessThanOrEqual(3);
    }
  });

  it("before/after split shows the original on the left", async () => {
    const src = testImage(3);
    const m = blurCPU(src, 0.15, 1e9);
    const recipe = [{ op: "exposure", ev: 1.5 }];
    const gpu = await run(src, m, m, recipe, 0.5);
    const cpu = renderCPU(src, m, m, normalizeRecipe(recipe), 0.5);
    expect(gpu.data[0]).toBe(src.data[0]);
    expect(Math.max(...cpu.data.map((v, i) => Math.abs(v - gpu.data[i])))).toBeLessThanOrEqual(3);
  });

  it("GPU blur levels match the CPU blur", async () => {
    const src = testImage(5, 96, 64);
    const out = await page.evaluate(
      (s) => (window as unknown as { DR: { blurs: (s: unknown) => { M: Img; L: Img } } }).DR.blurs(s),
      plain(src),
    );
    for (const [level, sigma] of [["M", 0.012], ["L", 0.045]] as const) {
      const cpu = blurCPU(src, sigma);
      const gpu = out[level];
      expect([gpu.w, gpu.h]).toEqual([cpu.w, cpu.h]);
      let sum = 0;
      for (let i = 0; i < cpu.data.length; i++) if (i % 4 !== 3) sum += Math.abs(cpu.data[i] - gpu.data[i]);
      expect(sum / ((cpu.data.length * 3) / 4), `mean error, level ${level}`).toBeLessThan(2);
    }
  });
});
