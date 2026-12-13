// Saved looks: the OpenUI Lang program (with the knob positions baked in as its defaults), the state, and the
// evaluated recipe. Applying one needs no model call. Stored in localStorage; exported and imported as files.

import { recipeToJSON } from "@/engine/ops";
import { bakeState, evaluateProgram, guardProgram, stripGen } from "@/rack/program";

export type Preset = {
  id: string;
  name: string;
  program: string;
  state: Record<string, unknown>;
  recipe: Record<string, unknown>[];
  thumb?: string;
  created: number;
};

const KEY = "darkroom.looks.v1";
const FILE_VERSION = 1;

export function makePreset(name: string, program: string, state: Record<string, unknown>, thumb?: string): Preset {
  // a look never carries a content edit: those belong to one photo
  const baked = stripGen(bakeState(program, state));
  const e = evaluateProgram(baked);
  return {
    id: `look-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim().slice(0, 40) || e.title || "My look",
    program: baked,
    state: e.state,
    recipe: recipeToJSON(e.ops),
    thumb,
    created: Date.now(),
  };
}

/** A preset is trusted only after the guard: imported files are user input. */
export function validPreset(x: unknown): Preset | null {
  if (!x || typeof x !== "object") return null;
  const p = x as Partial<Preset>;
  if (typeof p.program !== "string" || p.program.length > 12_000 || typeof p.name !== "string") return null;
  const g = guardProgram(p.program);
  if (g.fatal) return null;
  const state = p.state && typeof p.state === "object" ? (p.state as Record<string, unknown>) : {};
  const e = evaluateProgram(p.program, state);
  return {
    id: typeof p.id === "string" ? p.id.slice(0, 60) : `look-${Math.random().toString(36).slice(2, 10)}`,
    name: p.name.slice(0, 40),
    program: p.program,
    state: e.state,
    recipe: recipeToJSON(e.ops),
    thumb: typeof p.thumb === "string" && p.thumb.startsWith("data:image/") && p.thumb.length < 200_000 ? p.thumb : undefined,
    created: typeof p.created === "number" ? p.created : Date.now(),
  };
}

export function loadPresets(storage: Pick<Storage, "getItem"> = localStorage): Preset[] {
  try {
    const raw = JSON.parse(storage.getItem(KEY) || "[]");
    return Array.isArray(raw) ? raw.map(validPreset).filter((p): p is Preset => !!p) : [];
  } catch {
    return [];
  }
}

export function savePresets(list: Preset[], storage: Pick<Storage, "setItem"> = localStorage) {
  try {
    storage.setItem(KEY, JSON.stringify(list));
  } catch {
    // storage full: drop thumbnails and try once more
    storage.setItem(KEY, JSON.stringify(list.map(({ thumb: _t, ...p }) => p)));
  }
}

export const presetsToFile = (list: Preset[]) => JSON.stringify({ app: "darkroom", version: FILE_VERSION, looks: list }, null, 2);

export function presetsFromFile(text: string): Preset[] {
  const data = JSON.parse(text);
  const looks = Array.isArray(data) ? data : data?.looks;
  if (!Array.isArray(looks)) throw new Error("That file has no Darkroom looks in it.");
  const ok = looks.map(validPreset).filter((p): p is Preset => !!p);
  if (!ok.length) throw new Error("None of the looks in that file could be read.");
  return ok;
}

// ---------------------------------------------------------------------------------------------------------------
// A minimal ZIP writer (stored, no compression: JPEGs don't shrink anyway) for batch downloads.

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, f.data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, f.data.length, true);
    cen.setUint32(24, f.data.length, true);
    cen.setUint16(28, name.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const cenSize = central.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cenSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
  let p = 0;
  for (const a of all) {
    out.set(a, p);
    p += a.length;
  }
  return out;
}
