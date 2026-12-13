import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import REPLAYS from "../src/data/replays.json";
import RECORDED from "../public/recorded/index.json";
import { evaluateProgram, extractProgram } from "../src/rack/program";

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const text = (chunks: [number, string][]) => chunks.map((c) => c[1]).join("");

describe("recorded fills", () => {
  it("every entry points at a patch and a mask on disk, inside the frame", () => {
    expect(RECORDED.length).toBeGreaterThan(0);
    for (const r of RECORDED) {
      expect(existsSync(`public/recorded/${r.file}.webp`), r.file).toBe(true);
      expect(existsSync(`public/recorded/${r.file}-mask.png`), r.file).toBe(true);
      const { x, y, w, h } = r.rect;
      expect(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 1.0001 && y + h <= 1.0001, r.file).toBe(true);
    }
  });

  it("every fill a recorded content-edit look asks for has a recording, with 4 versions", () => {
    let fills = 0;
    for (const look of REPLAYS as any[]) {
      const ops = (evaluateProgram(extractProgram(text(look.chunks))).raw ?? []) as any[];
      for (const op of ops.filter((o) => o.op === "gen" && o.kind === "fill")) {
        fills++;
        const hits = RECORDED.filter((r) => r.sample === look.sample && norm(r.mask) === norm(op.mask) && norm(r.prompt) === norm(op.prompt));
        expect(hits.map((h) => h.seed), `${look.id}: ${op.mask} / ${op.prompt}`).toContain(op.seed);
        expect(new Set(hits.map((h) => h.seed)).size, look.id).toBeGreaterThanOrEqual(4);
      }
    }
    expect(fills).toBeGreaterThanOrEqual(6);
  });

  it("every removal a recorded look asks for has a recording with its area chips (the hosted demo runs no model)", () => {
    let removals = 0;
    for (const look of REPLAYS as any[]) {
      const ops = (evaluateProgram(extractProgram(text(look.chunks))).raw ?? []) as any[];
      for (const op of ops.filter((o) => o.op === "gen" && o.kind === "remove")) {
        removals++;
        const hit = (RECORDED as any[]).find((r) => r.kind === "remove" && r.sample === look.sample && norm(r.mask) === norm(op.mask) && r.seed === (Number(op.seed) || 1));
        expect(hit, `${look.id}: ${op.mask}`).toBeTruthy();
        expect(hit.chips?.length, look.id).toBeGreaterThan(0);
      }
    }
    expect(removals).toBeGreaterThanOrEqual(2);
  });
});
