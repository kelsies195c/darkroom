// What the model knows about the photo: a compact text context computed in the browser. The model never sees pixels.

import { clamp, luma, rgb2hsv, rgbToHex, toLin, toSrgb, type Vec3 } from "./color";
import type { Img } from "./cpu";

export type ImageStats = {
  width: number;
  height: number;
  hist: { r: number[]; g: number[]; b: number[]; l: number[] };
  meanL: number;
  contrast: number;
  p02: number;
  p98: number;
  clipLow: number;
  clipHigh: number;
  saturation: number;
  balance: Vec3;
  cast: string;
  suggest: { ev: number; temp: number };
  dominant: { hex: string; share: number }[];
};

export const BINS = 64;

export function computeStats(img: Img, width = img.w, height = img.h): ImageStats {
  const hist = { r: new Array(BINS).fill(0), g: new Array(BINS).fill(0), b: new Array(BINS).fill(0), l: new Array(BINS).fill(0) };
  const lHist = new Array(256).fill(0);
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  let n = 0;
  let sumL = 0;
  let sumL2 = 0;
  let sumLinL = 0;
  let sumSat = 0;
  const mid: Vec3 = [0, 0, 0];
  let midN = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    const c: Vec3 = [img.data[i] / 255, img.data[i + 1] / 255, img.data[i + 2] / 255];
    const l = luma(c);
    hist.r[Math.min(BINS - 1, (c[0] * BINS) | 0)]++;
    hist.g[Math.min(BINS - 1, (c[1] * BINS) | 0)]++;
    hist.b[Math.min(BINS - 1, (c[2] * BINS) | 0)]++;
    hist.l[Math.min(BINS - 1, (l * BINS) | 0)]++;
    lHist[Math.min(255, Math.round(l * 255))]++;
    sumL += l;
    sumL2 += l * l;
    sumLinL += luma([toLin(c[0]), toLin(c[1]), toLin(c[2])]);
    sumSat += rgb2hsv(c)[1];
    if (l > 0.12 && l < 0.88) {
      mid[0] += toLin(c[0]);
      mid[1] += toLin(c[1]);
      mid[2] += toLin(c[2]);
      midN++;
    }
    const key = ((img.data[i] >> 5) << 6) | ((img.data[i + 1] >> 5) << 3) | (img.data[i + 2] >> 5);
    const bk = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    bk.n++;
    bk.r += c[0];
    bk.g += c[1];
    bk.b += c[2];
    buckets.set(key, bk);
    n++;
  }
  n = Math.max(1, n);
  const meanL = sumL / n;
  const pct = (q: number) => {
    let acc = 0;
    for (let i = 0; i < 256; i++) if ((acc += lHist[i]) >= q * n) return i / 255;
    return 1;
  };
  const balance: Vec3 = midN ? [mid[0] / midN, mid[1] / midN, mid[2] / midN] : [1, 1, 1];
  const hsv = rgb2hsv([toSrgb(balance[0]), toSrgb(balance[1]), toSrgb(balance[2])].map((x) => clamp(x, 0, 1)) as Vec3);
  const hue = hsv[0] * 360;
  const name = hue < 15 || hue >= 345 ? "red" : hue < 45 ? "orange/amber" : hue < 70 ? "yellow" : hue < 160 ? "green" : hue < 200 ? "cyan" : hue < 260 ? "blue" : hue < 300 ? "purple" : "magenta";
  const cast =
    hsv[1] < 0.08 ? "neutral" : `${hsv[1] > 0.3 ? "strong " : hsv[1] < 0.15 ? "slight " : ""}${name} cast${hsv[1] > 0.3 && name === "orange/amber" ? " (tungsten light)" : ""}`;
  // the wb.temp that would neutralise red/blue (see the wb op: r *= 1 + 0.45t, b *= 1 - 0.45t)
  const t = (balance[2] - balance[0]) / (0.45 * Math.max(1e-4, balance[0] + balance[2]));
  const meanLin = sumLinL / n;
  const dominant = [...buckets.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, 5)
    .map((bk) => ({ hex: rgbToHex([bk.r / bk.n, bk.g / bk.n, bk.b / bk.n]), share: Math.round((bk.n / n) * 100) / 100 }));
  return {
    width,
    height,
    hist,
    meanL,
    contrast: Math.sqrt(Math.max(0, sumL2 / n - meanL * meanL)),
    p02: pct(0.02),
    p98: pct(0.98),
    clipLow: (lHist[0] + lHist[1]) / n,
    clipHigh: (lHist[254] + lHist[255]) / n,
    saturation: sumSat / n,
    balance,
    cast,
    suggest: {
      ev: Math.round(clamp(Math.log2(0.16 / Math.max(1e-4, meanLin)) * 0.75, -2, 2) * 100) / 100,
      temp: Math.round(clamp(t * 100 * 0.8, -100, 100)),
    },
    dominant,
  };
}

const f2 = (x: number) => x.toFixed(2);
const pctS = (x: number) => `${(x * 100).toFixed(1)}%`;

/** The text the model gets. Short, factual, with the numbers it needs to pick starting values. */
export function contextText(s: ImageStats): string {
  const aspect = s.width / s.height;
  const orient = aspect > 1.05 ? "horizontal frame" : aspect < 0.95 ? "vertical frame" : "square frame";
  const brightness = s.meanL < 0.22 ? "very dark" : s.meanL < 0.36 ? "dark" : s.meanL > 0.68 ? "very bright" : s.meanL > 0.56 ? "bright" : "medium";
  const contrast = s.contrast < 0.13 ? "flat" : s.contrast > 0.27 ? "contrasty" : "normal";
  const sat = s.saturation < 0.15 ? "muted" : s.saturation > 0.45 ? "very saturated" : "moderate";
  return [
    `Photo: ${s.width}x${s.height} ${orient} (aspect ${aspect.toFixed(2)}).`,
    `Light: mean luminance ${f2(s.meanL)} (${brightness}), contrast ${f2(s.contrast)} (${contrast}), 2-98% range ${f2(s.p02)}-${f2(s.p98)}, clipped shadows ${pctS(s.clipLow)}, clipped highlights ${pctS(s.clipHigh)}.`,
    `Colour: ${s.cast}; mid-tone linear RGB ${s.balance.map(f2).join("/")}; saturation ${f2(s.saturation)} (${sat}).`,
    `Neutral starting points: exposure ev ${s.suggest.ev >= 0 ? "+" : ""}${s.suggest.ev}, wb temp ${s.suggest.temp} (only if the look wants a neutral base).`,
    `Dominant colours: ${s.dominant.map((d) => `${d.hex} ${Math.round(d.share * 100)}%`).join(", ")}.`,
  ].join("\n");
}
