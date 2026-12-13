import { describe, expect, it } from "vitest";
import REPLAYS from "../src/data/replays.json";
import { generate, replayFetcher } from "../src/rack/generate";
import { bakeState, evaluateProgram, extractProgram, patchedStates } from "../src/rack/program";

const look = (REPLAYS as any[]).find((r) => r.id === "street-90s");
const text = (chunks: [number, string][]) => chunks.map((c) => c[1]).join("");

describe("follow-up edits", () => {
  it("'less grain, warmer' changes only the states it names; the user's other knob positions stay put", async () => {
    const program = extractProgram(text(look.chunks));
    const start = evaluateProgram(program);
    // the user has moved a knob the follow-up does not mention
    const moved = Object.keys(start.state).find((k) => typeof start.state[k] === "number" && !/grain|temp|warm/i.test(k) && k !== "$wipe")!;
    const userState = { ...start.state, [moved]: (start.state[moved] as number) + 0.05 };
    const follow = look.follow.find((f: any) => f.prompt === "less grain, warmer");
    const res = await generate({ prompt: follow.prompt, base: bakeState(program, userState), fetcher: replayFetcher({ prompt: follow.prompt, chunks: follow.chunks.map((c: [number, string]) => [0, c[1]]) }) });
    expect(res.calls).toBe(0);
    expect(res.fallback).toBe(false);
    const changed = patchedStates(res.patch);
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.length).toBeLessThanOrEqual(3);
    const after = evaluateProgram(res.program);
    const grainKey = changed.find((k) => /grain/i.test(k))!;
    expect(after.state[grainKey] as number).toBeLessThan(start.state[grainKey] as number);
    // untouched: the knob the user moved keeps the user's value
    expect(after.state[moved]).toBeCloseTo(userState[moved] as number, 4);
    for (const k of Object.keys(start.state)) if (!changed.includes(k) && k !== moved) expect(after.state[k]).toEqual(start.state[k]);
  });
});
