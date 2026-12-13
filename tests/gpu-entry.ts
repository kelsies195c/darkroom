import { Pipeline, readBlur } from "../src/engine/pipeline";
import { normalizeRecipe } from "../src/engine/ops";
import type { Img } from "../src/engine/cpu";

const toImg = (o: { w: number; h: number; data: number[] }): Img => ({ w: o.w, h: o.h, data: new Uint8Array(o.data) });
let pipe: Pipeline | null = null;
const get = () => (pipe ??= new Pipeline(document.getElementById("c") as HTMLCanvasElement));

Object.assign(window, {
  DR: {
    render(src: { w: number; h: number; data: number[] }, m: { w: number; h: number; data: number[] } | null, l: { w: number; h: number; data: number[] } | null, recipe: unknown, split = 0) {
      const p = get();
      p.setSource(toImg(src));
      if (m && l) p.setBlurs(toImg(m), toImg(l));
      p.render(normalizeRecipe(recipe), { offscreen: true, split });
      const out = p.readPixels();
      return { w: out.w, h: out.h, data: Array.from(out.data) };
    },
    blurs(src: { w: number; h: number; data: number[] }) {
      const p = get();
      p.setSource(toImg(src));
      const M = readBlur(p, "M");
      const L = readBlur(p, "L");
      return { M: { w: M.w, h: M.h, data: Array.from(M.data) }, L: { w: L.w, h: L.h, data: Array.from(L.data) } };
    },
  },
});
