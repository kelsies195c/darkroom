// Turns the recorded model replies ($DARKROOM_RECORD_DIR/calls.jsonl) into src/data/replays.json: the latest
// first-ask reply and follow-up reply for each look in scripts/replays.json (the repaired reply when a repair ran).
import { readFileSync, writeFileSync } from "node:fs";

const dir = process.env.DARKROOM_RECORD_DIR || "local/rec";
const looks = JSON.parse(readFileSync(new URL("./replays.json", import.meta.url), "utf8")) as { id: string; sample: string; prompt: string; follow?: string[] }[];
const calls = readFileSync(`${dir}/calls.jsonl`, "utf8")
  .trim()
  .split("\n")
  .map((l) => JSON.parse(l) as { prompt: string; follow: boolean; retry: boolean; chunks: [number, string][] });
// the last reply for a prompt: after a repair round that is the repaired one
const last = (prompt: string, follow: boolean) => [...calls].reverse().find((c) => c.prompt === prompt && c.follow === follow);
const out = looks.flatMap((l) => {
  const main = last(l.prompt, false);
  if (!main) {
    console.warn(`missing: ${l.prompt}`);
    return [];
  }
  const follow = (l.follow ?? []).map((p) => last(p, true)).filter((c): c is NonNullable<typeof c> => !!c).map((c) => ({ prompt: c.prompt, chunks: c.chunks }));
  return [{ id: l.id, sample: l.sample, prompt: l.prompt, chunks: main.chunks, follow }];
});
writeFileSync(new URL("../src/data/replays.json", import.meta.url), `${JSON.stringify(out)}\n`);
console.log(`wrote ${out.length} replays`);
