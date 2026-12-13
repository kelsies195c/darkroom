// POST /api/gen: one generative fill on the local GPU endpoint. The browser sends a crop around the mask, the prompt
// and a seed; it gets an image back and blends it in only inside the mask. GET /api/gen: is an endpoint connected.

import { fromEnv, GenError, MODEL, NO_ENDPOINT, pngSize, serial } from "@/server/gen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_SIDE = 1024;
const MAX_BYTES = 4_000_000;
const queue = serial();

export async function GET() {
  // live: a text model is set up too; without either, the browser only replays recordings
  return Response.json({ local: !!fromEnv(), model: MODEL, live: Boolean(process.env.OPENUI_LLM_API_BASE && process.env.OPENUI_LLM_API_KEY) });
}

const fail = (e: GenError) => Response.json({ error: e.message, code: e.code }, { status: e.status });

export async function POST(req: Request) {
  const provider = fromEnv();
  if (!provider) return fail(new GenError("no-endpoint", NO_ENDPOINT, 503));
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail(new GenError("bad-request", "Expected a form with the image and the prompt.", 400));
  }
  const file = form.get("image");
  const prompt = String(form.get("prompt") ?? "").trim().slice(0, 400);
  const seed = Math.max(0, Math.min(2 ** 31 - 1, Math.floor(Number(form.get("seed") ?? 1)) || 1));
  const width = Math.round(Number(form.get("width")));
  const height = Math.round(Number(form.get("height")));
  if (!(file instanceof Blob) || file.size > MAX_BYTES) return fail(new GenError("bad-request", "The crop is missing or too large.", 400));
  if (!prompt) return fail(new GenError("bad-request", "Say what to put there.", 400));
  if (!(width >= 64 && width <= MAX_SIDE && height >= 64 && height <= MAX_SIDE)) return fail(new GenError("bad-request", "Output size must be 64–1024 px.", 400));
  const image = new Uint8Array(await file.arrayBuffer());
  const size = pngSize(image);
  if (!size || size.w > MAX_SIDE || size.h > MAX_SIDE) return fail(new GenError("bad-request", "The crop must be a PNG up to 1024×1024.", 400));
  try {
    const r = await queue(() => provider.edit({ image, prompt, seed, width, height, signal: req.signal }));
    return new Response(r.png.slice().buffer, {
      headers: { "Content-Type": r.type, "Cache-Control": "no-store", "X-Gen-Model": provider.model, "X-Gen-Ms": String(r.ms) },
    });
  } catch (e) {
    return fail(e instanceof GenError ? e : new GenError("upstream", "The local image model failed.", 502));
  }
}
