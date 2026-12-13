import { describe, expect, it } from "vitest";
import { decodeLook, encodeLook } from "../src/lib/share";
import { fallbackRack } from "../src/rack/program";

describe("share links", () => {
  it("carry the program and the knob positions, and come back through the guard", async () => {
    const token = await encodeLook("Warm room", fallbackRack({ ev: 0.4, temp: -20 }), { $exposure: 1.1, $temp: -35 });
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(token.length).toBeLessThan(1600);
    const p = await decodeLook(token);
    expect(p?.name).toBe("Warm room");
    expect(p?.state.$exposure).toBe(1.1);
    expect(p?.state.$temp).toBe(-35);
    expect(p?.recipe.find((r) => r.op === "exposure")).toBeTruthy();
  });

  it("refuse anything that is not a look", async () => {
    expect(await decodeLook("not-a-look")).toBeNull();
    const junk = await encodeLook("x", "root = Nothing()", {});
    expect(await decodeLook(junk)).toBeNull();
  });
});
