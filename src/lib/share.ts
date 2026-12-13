// Share links: the look (program + knob positions) travels in the URL fragment, compressed. The photo never does,
// and the fragment is not sent to the server. Opening a link applies the look to whatever photo is open: 0 model calls.

import { bakeState, stripGen } from "@/rack/program";
import { type Preset, validPreset } from "./presets";

const MAX_JSON = 24_000;

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream)).arrayBuffer());
}

export async function encodeLook(name: string, program: string, state: Record<string, unknown>): Promise<string> {
  const json = JSON.stringify({ v: 1, n: name, p: stripGen(bakeState(program, state)) });
  return b64url(await through(new TextEncoder().encode(json), new CompressionStream("deflate-raw")));
}

/** A link is user input: decoded, size-capped and put through the same guard as an imported file. */
export async function decodeLook(token: string): Promise<Preset | null> {
  try {
    const bytes = await through(fromB64url(token), new DecompressionStream("deflate-raw"));
    if (bytes.length > MAX_JSON) return null;
    const x = JSON.parse(new TextDecoder().decode(bytes));
    if (!x || x.v !== 1) return null;
    return validPreset({ name: String(x.n ?? "Shared look"), program: x.p, state: {} });
  } catch {
    return null;
  }
}

export const LINK_PREFIX = "#look=";
