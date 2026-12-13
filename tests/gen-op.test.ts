import { describe, expect, it } from "vitest";
import { webcrypto } from "node:crypto";
import { normalizeRecipe } from "@/engine/ops";
import { activeOps } from "@/engine/shader";
import { cacheKey } from "@/gen/cache";
import { editPrompt, fetchEndpoint, groupBoxes, KEY_MODEL, removalRoute, removePrompt } from "@/gen/manager";
import { makePreset } from "@/lib/presets";
import { evaluateProgram, guardProgram, stripGen } from "@/rack/program";
import { parseMask } from "@/gen/segments";

if (!globalThis.crypto?.subtle) (globalThis as { crypto: unknown }).crypto = webcrypto;

const PROGRAM = `root = Rack("Quiet Sunset", "note", recipe, [people, sky, film])
$peopleMask = "person"
$skyMask = "sky"
$skyPrompt = "a warm sunset sky"
$skySeed = 7
$skyStrength = 1
$warmth = 22
$wipe = 0
recipe = [{op: "gen", kind: "remove", mask: $peopleMask}, {op: "gen", kind: "fill", mask: $skyMask, prompt: $skyPrompt, seed: $skySeed, strength: $skyStrength}, {op: "wb", temp: $warmth}, {op: "fade", amount: 0.15}]
people = Section("People", [MaskPicker("Remove", $peopleMask), ReplayNote()])
sky = Section("Sky", [GenLayer("Sunset", $skySeed, $skyPrompt), MaskPicker("Area", $skyMask), Strength("Blend", $skyStrength)])
film = Section("Film", [Knob("Warmth", $warmth, -40, 60, 1), BeforeAfter($wipe)])`;

describe("the gen op", () => {
  it("is guarded like any op: a fill needs a prompt, every gen op needs a mask, text is trimmed and capped", () => {
    const problems: string[] = [];
    const ops = normalizeRecipe(
      [
        { op: "gen", kind: "fill", mask: "sky" },
        { op: "gen", kind: "remove", mask: "" },
        { op: "gen", kind: "fill", mask: "  the   sky ", prompt: "x".repeat(400), seed: 99999 },
        { op: "gen", kind: "paint", mask: "sky", prompt: "a" },
      ],
      problems,
    );
    expect(problems.some((p) => /prompt/.test(p))).toBe(true);
    expect(problems.some((p) => /mask/.test(p))).toBe(true);
    const third = ops.find((o) => o.params.mask === "the sky")!;
    expect(String(third.params.prompt).length).toBe(300);
    expect(third.params.seed).toBe(9999);
    expect(ops.every((o) => ["remove", "fill"].includes(String(o.params.kind)))).toBe(true);
  });

  it("never reaches the shader: it changes the source, not the pixel pipeline", () => {
    const ops = normalizeRecipe([{ op: "gen", kind: "remove", mask: "person" }, { op: "exposure", ev: 0.5 }]);
    expect(ops.map((o) => o.op)).toEqual(["gen", "exposure"]);
    expect(activeOps(ops).map((o) => o.op)).toEqual(["exposure"]);
  });

  it("the example rack passes the guard", () => {
    expect(guardProgram(PROGRAM).problems).toEqual([]);
  });

  it("a removal-only rack passes the guard: its MaskPicker is the control", () => {
    const p = `root = Rack("Remove Tourists", "People out.", recipe, [people, compare])
$peopleMask = "person"
$wipe = 0
recipe = [{op: "gen", kind: "remove", mask: $peopleMask}]
people = Section("People", [MaskPicker("Remove", $peopleMask), ReplayNote()])
compare = Section("Compare", [BeforeAfter($wipe)])`;
    expect(guardProgram(p).problems).toEqual([]);
  });

  it("asks the image model for the area only", () => {
    expect(editPrompt("fill", "the sky", "a sunset")).toMatch(/where the sky is, show a sunset\. Keep everything that is not sky/);
    expect(editPrompt("fill", "not dog", "a snowy field")).toMatch(/keep the dog exactly as it is and change everything around it to a snowy field/);
    expect(editPrompt("fill", "all", "make it winter")).toMatch(/^make it winter\. Keep the composition/);
  });
});

describe("mask words", () => {
  it("reads a word, or everything but a word", () => {
    expect(parseMask("the tourists")).toEqual({ word: "person", invert: false, above: false });
    expect(parseMask("not dog")).toEqual({ word: "dog", invert: true, above: false });
    expect(parseMask("behind the dog")).toEqual({ word: "dog", invert: true, above: false });
    expect(parseMask("background of the people")).toEqual({ word: "person", invert: true, above: false });
    expect(parseMask("hedge")).toEqual({ word: "tree", invert: false, above: false });
  });
  it("reads 'on <surface>' as the surface and the space above it; the surface alone stays the surface", () => {
    expect(parseMask("on table")).toEqual({ word: "table", invert: false, above: true });
    expect(parseMask("on the table")).toEqual({ word: "table", invert: false, above: true });
    expect(parseMask("on top of the desk")).toEqual({ word: "table", invert: false, above: true });
    expect(parseMask("tablecloth")).toEqual({ word: "table", invert: false, above: false });
  });
});

describe("saved looks and share links", () => {
  it("strip every gen op, the parts that showed them, empty sections and unused $states", () => {
    const s = stripGen(PROGRAM);
    expect(s).not.toMatch(/"gen"|MaskPicker|GenLayer|Strength|ReplayNote|\$skyPrompt|\$peopleMask/);
    expect(s).not.toMatch(/^people =|^sky =/m);
    expect(s).toMatch(/root = Rack\("Quiet Sunset", "note", recipe, \[film\]\)/);
    expect(guardProgram(s).problems).toEqual([]);
    expect(evaluateProgram(s).ops.map((o) => o.op)).toEqual(["wb", "fade"]);
  });

  it("a preset made from a rack with content edits holds only the look", () => {
    const p = makePreset("Sunset", PROGRAM, { $warmth: 30 });
    expect(p.recipe.map((r) => r.op)).toEqual(["wb", "fade"]);
    expect(p.program).toMatch(/\$warmth = 30/);
    expect(p.program).not.toMatch(/gen/);
  });

  it("leaves a look without gen ops untouched", () => {
    const plain = PROGRAM.split("\n").filter((l) => !/Mask|Prompt|Seed|Strength|^people|^sky/.test(l)).join("\n").replace(/\{op: "gen"[^}]*\}, /g, "").replace("[people, sky, film]", "[film]");
    expect(stripGen(plain)).toBe(plain);
  });
});

describe("the result cache key", () => {
  const base = { photo: "abc", kind: "fill", mask: "sky|*|", prompt: "a sunset", seed: 7, model: "FLUX.2 klein 4B" };
  it("is stable, ignores prompt spacing and case, and changes with everything that decides the result", async () => {
    const k = await cacheKey(base);
    expect(k).toMatch(/^[0-9a-f]{64}$/);
    expect(await cacheKey({ ...base, prompt: "  A   Sunset " })).toBe(k);
    for (const change of [{ photo: "abd" }, { mask: "sky|sky-0|" }, { prompt: "a storm" }, { seed: 8 }, { model: "other" }, { kind: "remove" }])
      expect(await cacheKey({ ...base, ...change })).not.toBe(k);
  });
  it("a removal doesn't depend on the seed", async () => {
    const r = { ...base, kind: "remove", prompt: "" };
    expect(await cacheKey({ ...r, seed: 1 })).toBe(await cacheKey({ ...r, seed: 2 }));
  });  it("is versioned by what made the result: the new fill and removal pipelines never pick up an old result", async () => {
    const old = await cacheKey({ ...base, model: "FLUX.2 klein 4B" });
    expect(await cacheKey({ ...base, model: KEY_MODEL.fill })).not.toBe(old);
    const r = { ...base, kind: "remove", prompt: "", mask: "person|*|" };
    const keys = await Promise.all(["migan-v2", KEY_MODEL.removeDevice, KEY_MODEL.removeLocal].map((model) => cacheKey({ ...r, model })));
    expect(new Set(keys).size).toBe(3);
  });
});

describe("where a removal runs (mocked fetch, no network)", () => {
  const reply = (body: unknown, ok = true) => (async () => ({ ok, json: async () => body })) as unknown as typeof fetch;
  it("on the local GPU when an endpoint is connected, in the browser otherwise", async () => {
    expect(removalRoute(await fetchEndpoint(reply({ local: true, model: "FLUX.2 klein 4B" })))).toBe("local");
    expect(removalRoute(await fetchEndpoint(reply({ local: false, model: "FLUX.2 klein 4B" })))).toBe("device");
    expect(removalRoute(await fetchEndpoint(reply({}, false)))).toBe("device");
    expect(removalRoute(await fetchEndpoint((async () => { throw new Error("offline"); }) as unknown as typeof fetch))).toBe("device");
    expect(removalRoute(null)).toBe("device");
  });
  it("asks the GPU to continue the background and add nothing", () => {
    const p = removePrompt("person");
    expect(p).toMatch(/remove the people completely/);
    expect(p).toMatch(/only the empty background/);
    expect(removePrompt("chairs")).toMatch(/remove the chairs/);
  });
  it("nearby areas share one GPU edit, far ones get their own", () => {
    const g = groupBoxes([{ x: 0, y: 0, w: 50, h: 100 }, { x: 80, y: 10, w: 40, h: 90 }, { x: 1500, y: 0, w: 60, h: 120 }], 450);
    expect(g).toHaveLength(2);
    expect(g[0]).toEqual({ x: 0, y: 0, w: 120, h: 100 });    // two halves of a crowd side by side: one edit, even though their union is wide
    expect(groupBoxes([{ x: 0, y: 500, w: 900, h: 400 }, { x: 950, y: 520, w: 900, h: 380 }], 450)).toHaveLength(1);
  });
});
