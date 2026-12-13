// Generative results are kept in IndexedDB by a hash of everything that decides them (the photo, the edit, the mask,
// the prompt, the seed, the model), so undo, redo and a reload cost nothing and never ask the model again.

import type { Img } from "@/engine/cpu";
import type { Mask, Rect } from "./mask";

export type LayerSource = "device" | "workers-ai" | "local" | "prepared";
export type Stored = { rect: Rect; patch: Img; mask: Mask; source: LayerSource; ms: number; model: string };

export type KeyParts = { photo: string; kind: string; mask: string; prompt: string; seed: number; model: string };

/** canonical JSON → SHA-256 hex; field order and prompt spacing/case don't matter */
export async function cacheKey(p: KeyParts): Promise<string> {
  const canon = JSON.stringify([p.photo, p.kind, p.mask.trim().toLowerCase(), p.prompt.replace(/\s+/g, " ").trim().toLowerCase(), p.kind === "remove" ? 0 : p.seed, p.model]);
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canon));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** a photo's identity: SHA-256 of a 64 px grey thumbnail plus its size (cheap, and stable across reloads) */
export async function photoHash(img: Img): Promise<string> {
  const S = 64;
  const g = new Uint8Array(S * S + 8);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const i = (Math.floor(((y + 0.5) / S) * img.h) * img.w + Math.floor(((x + 0.5) / S) * img.w)) * 4;
      g[y * S + x] = (img.data[i] * 3 + img.data[i + 1] * 6 + img.data[i + 2]) / 10;
    }
  new DataView(g.buffer).setUint32(S * S, img.w);
  new DataView(g.buffer).setUint32(S * S + 4, img.h);
  const d = await crypto.subtle.digest("SHA-256", g);
  return [...new Uint8Array(d)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------------------------------------------------------

const DB = "darkroom-gen";
const STORE = "layers";
let dbP: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return (dbP ??= new Promise((resolve) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => resolve(null);
  }));
}

export async function getLayer(key: string): Promise<Stored | null> {
  const d = await db();
  if (!d) return null;
  return new Promise((resolve) => {
    const r = d.transaction(STORE).objectStore(STORE).get(key);
    r.onsuccess = () => resolve((r.result as Stored) ?? null);
    r.onerror = () => resolve(null);
  });
}

export async function putLayer(key: string, v: Stored): Promise<void> {
  const d = await db();
  if (!d) return;
  await new Promise<void>((resolve) => {
    const t = d.transaction(STORE, "readwrite");
    t.objectStore(STORE).put(v, key);
    t.oncomplete = () => resolve();
    t.onerror = () => resolve();
  });
}
