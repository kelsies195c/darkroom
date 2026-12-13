// Generative fill on the server: one provider interface, two implementations.
//   cloudflare: Workers AI, @cf/black-forest-labs/flux-2-klein-4b, free daily allocation (10,000 neurons, 00:00 UTC)
//   local:      the same model on this machine's GPU through stable-diffusion.cpp's sd-server (development, the film)
// The browser sends a crop under 512 px around the mask and gets an image back; it blends it in only inside the mask.

export const MODEL = "flux-2-klein-4b";
export const CF_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";

export type EditRequest = { image: Uint8Array; prompt: string; seed: number; width: number; height: number; signal?: AbortSignal };
export type EditResult = { png: Uint8Array; type: string; ms: number; neurons?: number };
export type Provider = { name: "cloudflare" | "local"; model: string; edit(r: EditRequest): Promise<EditResult> };

export type GenErrorCode = "config" | "quota" | "busy" | "timeout" | "upstream" | "bad-request";
export class GenError extends Error {
  constructor(
    readonly code: GenErrorCode,
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 60_000;

async function timed(fetcher: typeof fetch, url: string, init: RequestInit, signal: AbortSignal | undefined, ms: number): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(new GenError("timeout", "The image model took too long. Try again.", 504)), ms);
  signal?.addEventListener("abort", () => ctl.abort(signal.reason));
  try {
    return await fetcher(url, { ...init, signal: ctl.signal });
  } catch (e) {
    if (e instanceof GenError) throw e;
    if (ctl.signal.aborted && ctl.signal.reason instanceof GenError) throw ctl.signal.reason;
    throw new GenError("upstream", "Couldn't reach the image model.", 502);
  } finally {
    clearTimeout(t);
  }
}

const b64 = (s: string) => new Uint8Array(Buffer.from(s, "base64"));

/** Workers AI over REST. Multipart: prompt, input_image_0 (PNG under 512 px), width, height, seed. */
export function cloudflare(accountId: string, token: string, fetcher: typeof fetch = fetch, timeoutMs = TIMEOUT_MS): Provider {
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${CF_MODEL}`;
  return {
    name: "cloudflare",
    model: MODEL,
    async edit(r) {
      const t0 = Date.now();
      const fd = new FormData();
      fd.append("prompt", r.prompt);
      fd.append("input_image_0", new Blob([r.image.slice()], { type: "image/png" }), "input_image_0.png");
      fd.append("width", String(r.width));
      fd.append("height", String(r.height));
      fd.append("seed", String(r.seed));
      const res = await timed(fetcher, url, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: fd }, r.signal, timeoutMs);
      const type = res.headers.get("content-type") ?? "";
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        // 3036: the account's daily free allocation is used up; 3040: out of capacity (both arrive as 429)
        if (res.status === 429 && /3036|daily free allocation/i.test(text)) throw new GenError("quota", "Today's free generative edits are used up. They come back at 00:00 UTC.", 429);
        if (res.status === 429) throw new GenError("busy", "The image model is busy. Try again in a moment.", 429);
        if (res.status === 401 || res.status === 403) throw new GenError("config", "The server's Cloudflare token was refused.", 502);
        throw new GenError("upstream", `The image model failed (${res.status}).`, 502);
      }
      if (type.startsWith("image/")) return { png: new Uint8Array(await res.arrayBuffer()), type, ms: Date.now() - t0 };
      const j = (await res.json().catch(() => null)) as { result?: { image?: string; usage?: { neurons?: number } }; image?: string } | null;
      const img = j?.result?.image ?? j?.image;
      if (!img) throw new GenError("upstream", "The image model returned no image.", 502);
      return { png: b64(img), type: "image/png", ms: Date.now() - t0, neurons: j?.result?.usage?.neurons };
    },
  };
}

/** stable-diffusion.cpp sd-server on this machine (scripts/gen-local.sh), the same FLUX.2 klein 4B */
export function local(base: string, fetcher: typeof fetch = fetch, timeoutMs = 120_000): Provider {
  return {
    name: "local",
    model: MODEL,
    async edit(r) {
      const t0 = Date.now();
      const res = await timed(
        fetcher,
        `${base.replace(/\/$/, "")}/v1/images/edits`,
        (() => {
          const fd = new FormData();
          fd.append("prompt", r.prompt);
          fd.append("image[]", new Blob([r.image.slice()], { type: "image/png" }), "input.png");
          fd.append("size", `${r.width}x${r.height}`);
          fd.append("n", "1");
          fd.append("output_format", "png");
          fd.append("extra_args", JSON.stringify({ seed: r.seed, sample_steps: 4, cfg_scale: 1 }));
          return { method: "POST", body: fd };
        })(),
        r.signal,
        timeoutMs,
      );
      if (!res.ok) throw new GenError("upstream", `The local image model failed (${res.status}).`, 502);
      const j = (await res.json().catch(() => null)) as { data?: { b64_json?: string }[] } | null;
      const img = j?.data?.[0]?.b64_json;
      if (!img) throw new GenError("upstream", "The local image model returned no image.", 502);
      return { png: b64(img), type: "image/png", ms: Date.now() - t0 };
    },
  };
}

/** the provider this server is configured for, or null (then only the prepared results work) */
export function fromEnv(env: Record<string, string | undefined> = process.env, fetcher: typeof fetch = fetch): Provider | null {
  const want = env.DARKROOM_GEN_PROVIDER ?? (env.CLOUDFLARE_ACCOUNT_ID ? "cloudflare" : "");
  if (want === "local") return local(env.DARKROOM_GEN_LOCAL_URL || "http://127.0.0.1:7861", fetcher);
  if (want === "cloudflare" && env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_API_TOKEN) return cloudflare(env.CLOUDFLARE_ACCOUNT_ID, env.CLOUDFLARE_API_TOKEN, fetcher);
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// The daily budget. Workers AI bills flux-2-klein-4b at 5.37 neurons per 512² input tile and 26.05 per 512² output
// tile; the free allocation is 10,000 neurons a day. We keep a margin and a per-visitor cap so one person can't
// spend the day's edits. ponytail: in memory per server instance; Cloudflare's own 429 (3036) is the hard stop.

export const NEURONS_PER_DAY = 10_000;
export const tiles = (w: number, h: number) => Math.ceil(w / 512) * Math.ceil(h / 512);
export const neurons = (inW: number, inH: number, outW: number, outH: number) => 5.37 * tiles(inW, inH) + 26.05 * tiles(outW, outH);
/** a typical edit: a ≤496 px crop in, ≤992 px out (4 tiles) */
export const TYPICAL = neurons(496, 496, 992, 992);

export type Budget = {
  /** null if allowed (and counted), or why not */
  take(ip: string, cost: number, now?: number): GenError | null;
  refund(ip: string, cost: number, now?: number): void;
  left(ip?: string, now?: number): { edits: number; mine: number; resetsAt: string };
  exhaust(now?: number): void;
};

export function createBudget(perDay = NEURONS_PER_DAY * 0.9, perIp = 15): Budget {
  let day = "";
  let used = 0;
  const byIp = new Map<string, number>();
  const roll = (now: number) => {
    const d = new Date(now).toISOString().slice(0, 10);
    if (d !== day) {
      day = d;
      used = 0;
      byIp.clear();
    }
  };
  const resets = (now: number) => new Date(Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate() + 1)).toISOString();
  return {
    take(ip, cost, now = Date.now()) {
      roll(now);
      if (used + cost > perDay) return new GenError("quota", "Today's free generative edits are used up. They come back at 00:00 UTC; removal and looks still work.", 429);
      if ((byIp.get(ip) ?? 0) >= perIp) return new GenError("quota", `That's ${perIp} generative edits from you today, the most one visitor gets. Removal and looks still work.`, 429);
      used += cost;
      byIp.set(ip, (byIp.get(ip) ?? 0) + 1);
      if (byIp.size > 5000) byIp.clear();
      return null;
    },
    refund(ip, cost, now = Date.now()) {
      roll(now);
      used = Math.max(0, used - cost);
      byIp.set(ip, Math.max(0, (byIp.get(ip) ?? 1) - 1));
    },
    left(ip, now = Date.now()) {
      roll(now);
      const edits = Math.max(0, Math.floor((perDay - used) / TYPICAL));
      return { edits, mine: Math.min(edits, perIp - (ip ? (byIp.get(ip) ?? 0) : 0)), resetsAt: resets(now) };
    },
    exhaust(now = Date.now()) {
      roll(now);
      used = perDay;
    },
  };
}

/** width and height of a PNG from its header, or null if it isn't one */
export function pngSize(b: Uint8Array): { w: number; h: number } | null {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (b.length < 24 || sig.some((v, i) => b[i] !== v)) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { w: dv.getUint32(16), h: dv.getUint32(20) };
}
