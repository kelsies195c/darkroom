// Fault pins: what is wrong with the photo, and where. Found once on the untouched photo, then re-checked on every
// edited frame so a pin turns from "to fix" into "fixed" while you turn a knob. Pure functions over small images.

import { luma, rgb2hsv, toLin, toSrgb, type Vec3 } from "./color";
import type { Img } from "./cpu";
import type { ImageStats } from "./stats";

export type FaultKind = "highlights" | "shadows" | "cast" | "dark" | "bright" | "flat";
export type Fault = {
  kind: FaultKind;
  label: string;
  /** the follow-up sent when the pin is clicked */
  fix: string;
  /** where the pin sits, 0..1 of the frame */
  x: number;
  y: number;
  /** the grid cell the measure is taken in (highlights, shadows) */
  cell?: number;
  /** how bad it was on the untouched photo */
  ref: number;
  hue?: number;
};

const GX = 8;
const GY = 6;
const HI = 0.985;
const LO = 0.02;

// a cast is judged on mid-tones that are not vividly coloured, and only when most of the frame leans the same way
// (a blue sky or a green lawn is a region, not a cast)
type Cell = { n: number; hi: number; lo: number; l: number; c: Vec3; nn: number; nc: Vec3 };

function grid(img: Img): Cell[] {
  const cells: Cell[] = Array.from({ length: GX * GY }, () => ({ n: 0, hi: 0, lo: 0, l: 0, c: [0, 0, 0] as Vec3, nn: 0, nc: [0, 0, 0] as Vec3 }));
  for (let y = 0; y < img.h; y++) {
    const gy = Math.min(GY - 1, ((y / img.h) * GY) | 0);
    for (let x = 0; x < img.w; x++) {
      const i = (y * img.w + x) * 4;
      const c: Vec3 = [img.data[i] / 255, img.data[i + 1] / 255, img.data[i + 2] / 255];
      const l = luma(c);
      const cell = cells[gy * GX + Math.min(GX - 1, ((x / img.w) * GX) | 0)];
      cell.n++;
      cell.l += l;
      if (l >= HI) cell.hi++;
      if (l <= LO) cell.lo++;
      cell.c[0] += toLin(c[0]);
      cell.c[1] += toLin(c[1]);
      cell.c[2] += toLin(c[2]);
      if (l > 0.12 && l < 0.88 && rgb2hsv(c)[1] < 0.6) {
        cell.nn++;
        cell.nc[0] += toLin(c[0]);
        cell.nc[1] += toLin(c[1]);
        cell.nc[2] += toLin(c[2]);
      }
    }
  }
  for (const c of cells) {
    const n = Math.max(1, c.n);
    c.l /= n;
    c.c = [c.c[0] / n, c.c[1] / n, c.c[2] / n];
  }
  return cells;
}

const centre = (i: number) => ({ x: ((i % GX) + 0.5) / GX, y: (Math.floor(i / GX) + 0.5) / GY });
const hsvOf = (lin: Vec3) => rgb2hsv(lin.map((v) => Math.min(1, Math.max(0, toSrgb(v)))) as Vec3);
const hueName = (h: number) => (h < 15 || h >= 345 ? "red" : h < 45 ? "orange" : h < 70 ? "yellow" : h < 160 ? "green" : h < 200 ? "cyan" : h < 260 ? "blue" : h < 300 ? "purple" : "magenta");
const hueDist = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
/** the colour of the near-neutral pixels; null when too few of them to judge */
function castOf(cells: Cell[]) {
  const n = cells.reduce((a, c) => a + c.n, 0);
  const nn = cells.reduce((a, c) => a + c.nn, 0);
  if (nn < n * 0.06) return null;
  const sum = cells.reduce((a, c) => [a[0] + c.nc[0], a[1] + c.nc[1], a[2] + c.nc[2]] as Vec3, [0, 0, 0] as Vec3);
  const [h, sat] = hsvOf([sum[0] / nn, sum[1] / nn, sum[2] / nn]);
  const hue = h * 360;
  const judged = cells.filter((c) => c.nn >= c.n * 0.2);
  const agree = judged.filter((c) => {
    const [ch, cs] = hsvOf([c.nc[0] / c.nn, c.nc[1] / c.nn, c.nc[2] / c.nn]);
    return cs > 0.06 && hueDist(ch * 360, hue) < 40;
  }).length;
  return { hue, sat, share: judged.length ? agree / judged.length : 0 };
}

/** Up to three faults of the untouched photo, worst first. */
export function findFaults(img: Img, s: ImageStats): Fault[] {
  const cells = grid(img);
  const out: (Fault & { score: number })[] = [];
  const frac = (c: Cell, k: "hi" | "lo") => c[k] / Math.max(1, c.n);
  const worst = (k: "hi" | "lo") => cells.reduce((b, c, i) => (frac(c, k) > frac(cells[b], k) ? i : b), 0);
  if (s.clipHigh > 0.008) {
    const i = worst("hi");
    const f = frac(cells[i], "hi");
    if (f > 0.12) out.push({ kind: "highlights", label: "Blown highlights", fix: "recover the blown highlights", ...centre(i), cell: i, ref: f, score: s.clipHigh * 12 });
  }
  if (s.clipLow > 0.02) {
    const i = worst("lo");
    const f = frac(cells[i], "lo");
    if (f > 0.25) out.push({ kind: "shadows", label: "Crushed shadows", fix: "open up the crushed shadows", ...centre(i), cell: i, ref: f, score: s.clipLow * 6 });
  }
  const cast = castOf(cells);
  // only the warm, tungsten side: on real photos a frame-wide blue or green lean is nearly always the subject (sea,
  // sky, lawn), and pinning it as a fault would be wrong more often than right
  if (cast && cast.sat > 0.1 && cast.share >= 0.6 && cast.hue >= 15 && cast.hue < 70) {
    // pin it where the cast shows most: the cell whose neutrals lean hardest the same way
    let best = -1;
    let bestSat = 0;
    cells.forEach((c, i) => {
      if (c.nn < c.n * 0.2) return;
      const [h, sat] = hsvOf([c.nc[0] / c.nn, c.nc[1] / c.nn, c.nc[2] / c.nn]);
      if (hueDist(h * 360, cast.hue) < 30 && sat > bestSat) {
        best = i;
        bestSat = sat;
      }
    });
    const name = hueName(cast.hue);
    if (best >= 0) out.push({ kind: "cast", label: `${name[0].toUpperCase()}${name.slice(1)} cast`, fix: `remove the ${name} colour cast`, ...centre(best), ref: cast.sat, hue: cast.hue, score: cast.sat * 3 });
  }
  const byL = (dir: 1 | -1) => cells.reduce((b, c, i) => ((c.l - cells[b].l) * dir > 0 ? i : b), 0);
  if (s.meanL < 0.3) out.push({ kind: "dark", label: "Too dark", fix: "it is too dark, brighten it", ...centre(byL(-1)), ref: s.meanL, score: (0.36 - s.meanL) * 4 });
  else if (s.meanL > 0.68) out.push({ kind: "bright", label: "Too bright", fix: "it is too bright, bring it down", ...centre(byL(1)), ref: s.meanL, score: (s.meanL - 0.66) * 4 });
  if (s.contrast < 0.11) out.push({ kind: "flat", label: "Flat", fix: "it looks flat, add contrast", x: 0.5, y: 0.5, ref: s.contrast, score: (0.14 - s.contrast) * 6 });
  const picked = out.sort((a, b) => b.score - a.score).slice(0, 3);
  // keep pins apart: nudge one that lands on another
  picked.forEach((p, i) => {
    for (const q of picked.slice(0, i))
      if (Math.hypot(p.x - q.x, (p.y - q.y) * 0.66) < 0.12) {
        p.y = p.y > 0.5 ? p.y - 0.16 : p.y + 0.16;
        p.x = Math.min(0.9, Math.max(0.1, p.x + 0.08));
      }
  });
  return picked.map(({ score: _score, ...f }) => f);
}

/** Is this fault gone from the edited frame? */
export function faultFixed(f: Fault, img: Img, s: ImageStats): boolean {
  switch (f.kind) {
    case "highlights":
    case "shadows": {
      const c = grid(img)[f.cell ?? 0];
      const now = (f.kind === "highlights" ? c.hi : c.lo) / Math.max(1, c.n);
      return now < Math.max(0.02, f.ref * 0.25);
    }
    case "cast": {
      const c = castOf(grid(img));
      return !c || c.sat < 0.06 || c.share < 0.4 || hueDist(c.hue, f.hue ?? 0) > 50;
    }
    case "dark":
      return s.meanL >= 0.36;
    case "bright":
      return s.meanL <= 0.62;
    case "flat":
      return s.contrast >= 0.15;
  }
}
