// Generative fill runs on a local GPU only: FLUX.2 klein 4B (Apache-2.0) behind a small endpoint on this machine
// (scripts/gen-local.sh), used when DARKROOM_GEN_URL is set. The browser sends a crop around the mask and blends the
// result back only inside the mask. Nothing goes to a hosted model; without the endpoint, sample photos replay
// recorded results and other photos get the local setup steps.

export const MODEL = "FLUX.2 klein 4B";

export type EditRequest = { image: Uint8Array; prompt: string; seed: number; width: number; height: number; signal?: AbortSignal };
export type EditResult = { png: Uint8Array; type: string; ms: number };
export type Provider = { url: string; model: string; edit(r: EditRequest): Promise<EditResult> };

export type GenErrorCode = "no-endpoint" | "timeout" | "upstream" | "bad-request";
export class GenError extends Error {
  constructor(
    readonly code: GenErrorCode,
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

export const NO_ENDPOINT =
  "Generative fill runs on a local GPU, and none is connected here. Run it locally to fill your own photos: scripts/gen-local.sh, then start Darkroom with DARKROOM_GEN_URL set. Removal and looks work here.";

async function timed(fetcher: typeof fetch, url: string, init: RequestInit, signal: AbortSignal | undefined, ms: number): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(new GenError("timeout", "The local image model took too long. Try again.", 504)), ms);
  signal?.addEventListener("abort", () => ctl.abort(signal.reason));
  try {
    return await fetcher(url, { ...init, signal: ctl.signal });
  } catch (e) {
    if (e instanceof GenError) throw e;
    if (ctl.signal.aborted && ctl.signal.reason instanceof GenError) throw ctl.signal.reason;
    throw new GenError("no-endpoint", NO_ENDPOINT, 503);
  } finally {
    clearTimeout(t);
  }
}

const b64 = (s: string) => new Uint8Array(Buffer.from(s, "base64"));

/** the local endpoint: stable-diffusion.cpp's sd-server (scripts/gen-local.sh), its synchronous JSON API with the
 *  crop as the edit reference. 4 steps, cfg 1 (klein is distilled). The PNG comes back without metadata. */
export function local(base: string, fetcher: typeof fetch = fetch, timeoutMs = 180_000): Provider {
  const url = base.replace(/\/$/, "");
  return {
    url,
    model: MODEL,
    async edit(r) {
      const t0 = Date.now();
      const body = JSON.stringify({
        prompt: `${r.prompt}<sd_cpp_extra_args>{"embed_image_metadata":false}</sd_cpp_extra_args>`,
        extra_images: [Buffer.from(r.image).toString("base64")],
        width: r.width,
        height: r.height,
        steps: 4,
        cfg_scale: 1,
        seed: r.seed,
      });
      const res = await timed(fetcher, `${url}/sdapi/v1/txt2img`, { method: "POST", headers: { "Content-Type": "application/json" }, body }, r.signal, timeoutMs);
      if (!res.ok) throw new GenError("upstream", `The local image model failed (${res.status}).`, 502);
      const j = (await res.json().catch(() => null)) as { images?: string[] } | null;
      const img = j?.images?.[0];
      if (!img) throw new GenError("upstream", "The local image model returned no image.", 502);
      return { png: b64(img.replace(/^data:image\/\w+;base64,/, "")), type: "image/png", ms: Date.now() - t0 };
    },
  };
}

/** the endpoint this server is set up for, or null */
export function fromEnv(env: Record<string, string | undefined> = process.env, fetcher: typeof fetch = fetch): Provider | null {
  return env.DARKROOM_GEN_URL ? local(env.DARKROOM_GEN_URL, fetcher) : null;
}

/** one GPU, one edit at a time. ponytail: in-process queue; one machine serves one person here */
export function serial() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job, job);
    tail = run.catch(() => {});
    return run;
  };
}

/** width and height of a PNG from its header, or null if it isn't one */
export function pngSize(b: Uint8Array): { w: number; h: number } | null {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (b.length < 24 || sig.some((v, i) => b[i] !== v)) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { w: dv.getUint32(16), h: dv.getUint32(20) };
}
