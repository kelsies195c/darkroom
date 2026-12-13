import { afterEach, describe, expect, it, vi } from "vitest";
import { blurCPU, renderCPU, type Img } from "../src/engine/cpu";
import { makePreset, presetsFromFile, presetsToFile, validPreset, zip, crc32 } from "../src/lib/presets";
import { evaluateProgram } from "../src/rack/program";
import REPLAYS from "../src/data/replays.json";
import { extractProgram } from "../src/rack/program";

const program = extractProgram((REPLAYS as any[]).find((r) => r.id === "street-90s").chunks.map((c: [number, string]) => c[1]).join(""));

function image(seed: number): Img {
  const w = 10, h = 7, data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([(i * 37 + seed * 11) % 256, (i * 53 + seed) % 256, (i * 19 + seed * 7) % 256, 255], i * 4);
  return { w, h, data };
}

describe("presets", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("round trip: save with tweaked knobs, export, import, apply to another image with 0 model calls", () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("no model calls allowed");
    });
    vi.stubGlobal("fetch", fetchSpy);
    const live = evaluateProgram(program);
    const knob = Object.keys(live.state).find((k) => typeof live.state[k] === "number" && k !== "$wipe")!;
    const tweaked = { ...live.state, [knob]: (live.state[knob] as number) * 0.5 + 0.01 };
    const preset = makePreset("Street 90s", program, tweaked);
    const [back] = presetsFromFile(presetsToFile([preset]));
    expect(back.name).toBe("Street 90s");
    expect(back.state[knob]).toBeCloseTo(tweaked[knob] as number, 4);
    // the baked program alone reproduces the tweaked values as its defaults
    expect(evaluateProgram(back.program).state[knob]).toBeCloseTo(tweaked[knob] as number, 4);
    const ops = evaluateProgram(back.program, back.state).ops;
    expect(JSON.stringify(ops)).toBe(JSON.stringify(evaluateProgram(program, tweaked).ops));
    // apply to a different photo
    const other = image(42);
    const out = renderCPU(other, blurCPU(other, 0.012), blurCPU(other, 0.045), ops);
    expect(out.data.some((v, i) => v !== other.data[i])).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects files that are not looks, and programs the guard can't use", () => {
    expect(() => presetsFromFile('{"looks": []}')).toThrow();
    expect(validPreset({ name: "x", program: 'root = Rack("x", "y", recipe, [])\nrecipe = [{op: "nope"}]' })).toBeNull();
    expect(validPreset({ name: "x", program: 42 })).toBeNull();
  });

  it("writes a valid zip (crc + headers)", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    const z = zip([{ name: "a.txt", data: new TextEncoder().encode("hello") }]);
    const dv = new DataView(z.buffer);
    expect(dv.getUint32(0, true)).toBe(0x04034b50);
    expect(dv.getUint32(z.length - 22, true)).toBe(0x06054b50);
    expect(dv.getUint16(z.length - 22 + 10, true)).toBe(1);
  });
});
