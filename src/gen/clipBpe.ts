// A minimal CLIP tokenizer for CLIPSeg's text prompts: lowercase words to BPE ids with the model's own tokenizer.json
// (vocab + merges). Prompts here are short object words ("sky", "power lines"), so only letters, digits and spaces
// are kept; for those characters CLIP's byte-level mapping is the identity.

export type ClipTokenizer = { vocab: Record<string, number>; ranks: Map<string, number> };

export const BOS = 49406;
export const EOS = 49407;

export function makeTokenizer(json: { model: { vocab: Record<string, number>; merges: (string | [string, string])[] } }): ClipTokenizer {
  const ranks = new Map<string, number>();
  json.model.merges.forEach((m, i) => ranks.set(Array.isArray(m) ? m.join(" ") : m, i));
  return { vocab: json.model.vocab, ranks };
}

function bpe(word: string, t: ClipTokenizer): string[] {
  let parts = [...word.slice(0, -1), `${word.slice(-1)}</w>`];
  for (;;) {
    let best = -1;
    let rank = Infinity;
    for (let i = 0; i < parts.length - 1; i++) {
      const r = t.ranks.get(`${parts[i]} ${parts[i + 1]}`);
      if (r !== undefined && r < rank) {
        rank = r;
        best = i;
      }
    }
    if (best < 0) return parts;
    parts = [...parts.slice(0, best), parts[best] + parts[best + 1], ...parts.slice(best + 2)];
  }
}

export function encode(text: string, t: ClipTokenizer, max = 77): number[] {
  const words = text.normalize("NFC").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").trim().split(/\s+/).filter(Boolean);
  const ids = [BOS];
  for (const w of words) for (const p of bpe(w, t)) if (t.vocab[p] !== undefined) ids.push(t.vocab[p]);
  return [...ids.slice(0, max - 1), EOS];
}

/** a batch padded with EOS, and its attention mask */
export function batch(texts: string[], t: ClipTokenizer): { ids: number[][]; mask: number[][]; len: number } {
  const ids = texts.map((x) => encode(x, t));
  const len = Math.max(...ids.map((x) => x.length));
  return { ids: ids.map((x) => [...x, ...Array(len - x.length).fill(EOS)]), mask: ids.map((x) => [...x.map(() => 1), ...Array(len - x.length).fill(0)]), len };
}
