import { describe, expect, it } from "vitest";
import { bbox, composite, coverage, cropFor, cutImg, cutMask, dropStray, emptyMask, feather, fillSize, grow, raiseAbove, resampleMask, type Mask } from "@/gen/mask";
import { blobs, canonical, describe as describeFound, refine, union } from "@/gen/segments";
import { batch, encode, makeTokenizer } from "@/gen/clipBpe";

const img = (w: number, h: number, f: (x: number, y: number) => [number, number, number]) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...f(x, y), 255], (y * w + x) * 4);
  return { w, h, data };
};
const square = (w: number, h: number, x0: number, y0: number, s: number): Mask => {
  const m = emptyMask(w, h);
  for (let y = y0; y < y0 + s; y++) for (let x = x0; x < x0 + s; x++) m.data[y * w + x] = 255;
  return m;
};

describe("mask operations", () => {
  it("grows and shrinks by the radius", () => {
    const m = square(40, 40, 15, 15, 10);
    expect(bbox(grow(m, 3))).toEqual({ x: 12, y: 12, w: 16, h: 16 });
    expect(bbox(grow(m, -3))).toEqual({ x: 18, y: 18, w: 4, h: 4 });
  });
  it("feathering keeps the mass and makes a monotonic, symmetric edge", () => {
    const m = square(60, 1, 20, 0, 20);
    const f = feather(m, 8);
    expect(coverage(f)).toBeCloseTo(coverage(m), 2);
    const row = [...f.data];
    for (let x = 10; x < 30; x++) expect(row[x + 1]).toBeGreaterThanOrEqual(row[x]);
    for (let x = 0; x < 9; x++) expect(Math.abs(row[19 - x] - (255 - row[20 + x]))).toBeLessThanOrEqual(1);
  });
  it("resampling a solid mask stays solid", () => {
    const m = square(10, 10, 0, 0, 10);
    expect(resampleMask(m, 37, 23).data.every((v) => v === 255)).toBe(true);
  });
});

describe("crop, pad, scale round trip", () => {
  it("a fill crops up to 768 px and asks for up to 1024 px, in multiples of 16", () => {
    const c = cropFor({ x: 1000, y: 200, w: 900, h: 500 }, 2000, 1228, 0.35, 768);
    expect(Math.max(c.outW, c.outH)).toBe(768);
    const o = fillSize(c.outW, c.outH);
    expect(Math.max(o.w, o.h)).toBe(1024);
    expect(o.w % 16 + (o.h % 16)).toBe(0);
    // a small crop is asked for at 1.5×, not blown up to 1024
    expect(fillSize(320, 240)).toEqual({ w: 480, h: 368 });
  });
  it("pads the mask box, fits under 512 px, sizes in multiples of 16", () => {
    const c = cropFor({ x: 1000, y: 600, w: 300, h: 200 }, 4000, 3000);
    expect(c.outW).toBeLessThanOrEqual(496);
    expect(c.outH).toBeLessThanOrEqual(496);
    expect(c.outW % 16).toBe(0);
    expect(c.px.x).toBeLessThan(1000);
    expect(c.px.x + c.px.w).toBeGreaterThan(1300);
    expect(c.rect.x).toBeCloseTo(c.px.x / 4000, 6);
  });
  it("stays inside the frame at the edges and for whole-frame edits", () => {
    const c = cropFor({ x: 0, y: 0, w: 50, h: 50 }, 800, 600);
    expect(c.px.x).toBe(0);
    expect(c.px.y).toBe(0);
    const all = cropFor(null, 800, 600);
    expect(all.rect).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });
  it("cutting a crop and compositing it back at another resolution lands in the same place", () => {
    const base = img(200, 100, () => [10, 10, 10]);
    const rect = { x: 0.25, y: 0.2, w: 0.5, h: 0.6 };
    const patch = img(64, 48, () => [250, 20, 20]);
    const solid = square(64, 48, 0, 0, 64);
    composite(base, patch, solid, rect, 1);
    const at = (x: number, y: number) => base.data[(y * 200 + x) * 4];
    expect(at(60, 40)).toBe(250);
    expect(at(40, 40)).toBe(10);
    expect(at(160, 40)).toBe(10);
    const back = cutImg(base, rect, 32, 24);
    expect(back.data[(12 * 32 + 16) * 4]).toBe(250);
    expect(cutMask(square(100, 100, 25, 25, 50), { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, 8, 8).data.every((v) => v === 255)).toBe(true);
  });
});

describe("blend", () => {
  it("outside the mask the base is untouched bit for bit; inside it follows mask × strength", () => {
    const base = img(50, 50, (x, y) => [x * 5, y * 5, 100]);
    const before = base.data.slice();
    const patch = img(50, 50, () => [0, 0, 0]);
    const m = feather(square(50, 50, 15, 15, 20), 6);
    composite(base, patch, m, { x: 0, y: 0, w: 1, h: 1 }, 0.5);
    for (let i = 0; i < m.data.length; i++) {
      const want = Math.round(before[i * 4 + 2] * (1 - (m.data[i] / 255) * 0.5));
      expect(Math.abs(base.data[i * 4 + 2] - want)).toBeLessThanOrEqual(1);
      if (m.data[i] === 0) expect(base.data[i * 4]).toBe(before[i * 4]);
    }
  });
  it("a fill's pixels go in as the model made them: no colour pull toward the old pixels at the seam", () => {
    // the old halo: a seam correction dragged the old bright sky back into the new dark one along the edge
    const base = img(40, 40, () => [230, 230, 240]);
    const storm = img(40, 40, () => [30, 30, 40]);
    const m = square(40, 40, 10, 10, 20);
    composite(base, storm, feather(m, 2), { x: 0, y: 0, w: 1, h: 1 }, 1);
    for (const [x, y] of [[12, 12], [20, 20], [27, 27]]) expect(base.data[(y * 40 + x) * 4]).toBeLessThanOrEqual(31);
    expect(base.data[(2 * 40 + 2) * 4]).toBe(230);
  });
});

describe("word masks", () => {
  it("maps what people say to what CLIPSeg is asked", () => {
    expect(canonical("the tourists in the background")).toBe("person");
    expect(canonical("Cars")).toBe("car");
    expect(canonical("the sky")).toBe("sky");
    expect(canonical("power lines")).toBe("power lines");
  });
  it("splits a mask into blobs, largest first, and describes the photo", () => {
    const m = emptyMask(50, 50);
    const a = square(50, 50, 2, 2, 10);
    const b = square(50, 50, 30, 30, 5);
    for (let i = 0; i < m.data.length; i++) m.data[i] = Math.max(a.data[i], b.data[i]);
    const bl = blobs(m, "person");
    expect(bl.map((x) => x.id)).toEqual(["person-0", "person-1"]);
    expect(bl[0].area).toBeCloseTo(100 / 2500, 5);
    expect(coverage(union(bl, 50, 50))).toBeCloseTo(125 / 2500, 5);
    const sky = square(50, 50, 0, 0, 25);
    expect(describeFound([{ word: "sky", area: 0.31, blobs: blobs(sky, "sky"), prob: sky }, { word: "person", area: 0.05, blobs: bl, prob: m }])).toBe("sky 31%, person ×2");
  });
  it("snaps a soft mask to the photo's edge", () => {
    const guide = img(40, 40, (x) => (x < 20 ? [240, 240, 240] : [20, 20, 20]));
    const soft = emptyMask(40, 40);
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) soft.data[y * 40 + x] = Math.max(0, Math.min(255, 255 - (x - 10) * 13));
    const r = refine(soft, guide, 4, 0.001);
    expect(r.data[20 * 40 + 15]).toBeGreaterThan(180);
    expect(r.data[20 * 40 + 25]).toBeLessThan(60);
  });
  it("tokenizes like CLIP and pads a batch", () => {
    const t = makeTokenizer({ model: { vocab: { "a</w>": 320, "c": 1, "a": 2, "t</w>": 3, "cat</w>": 2368, "ca": 5 }, merges: ["c a", "ca t</w>"] } });
    expect(encode("A cat!", t)).toEqual([49406, 320, 2368, 49407]);
    const b = batch(["cat", "a cat"], t);
    expect(b.ids[0]).toEqual([49406, 2368, 49407, 49407]);
    expect(b.mask[0]).toEqual([1, 1, 1, 0]);
  });

  it("'on table' keeps the table and the space above it, for something standing on it", () => {
    const t = emptyMask(10, 20);
    for (let y = 14; y < 18; y++) for (let x = 3; x < 7; x++) t.data[y * 10 + x] = 255;
    const up = raiseAbove(t, 6);
    expect(up.data[8 * 10 + 4]).toBe(255); // 6 px above the top
    expect(up.data[7 * 10 + 4]).toBe(0); // beyond that
    expect(up.data[16 * 10 + 4]).toBe(255); // the table itself
    expect(up.data[19 * 10 + 4]).toBe(0); // below it
    expect(up.data[10 * 10 + 1]).toBe(0); // not beside it
  });

  it("drops a traced island the word model doesn't back (a quarry read as sky), keeps the rest", () => {
    const m = emptyMask(20, 20);
    for (let i = 0; i < 20 * 8; i++) m.data[i] = 255; // the sky, rows 0-7
    for (let y = 14; y < 16; y++) for (let x = 10; x < 13; x++) m.data[y * 20 + x] = 255; // an island on the hill
    const prob = emptyMask(10, 10);
    for (let i = 0; i < 10 * 5; i++) prob.data[i] = 200; // the word model: sky up top only
    const out = dropStray(m, prob, 60);
    expect(out.data[3 * 20 + 5]).toBe(255);
    expect(out.data[15 * 20 + 11]).toBe(0);
  });
});
