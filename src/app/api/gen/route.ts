// POST /api/gen: one generative fill. The browser sends a crop under 512 px around the mask (never the whole photo
// unless the edit is whole-frame), the prompt and a seed; it gets an image back and blends it in only inside the
// mask. GET /api/gen: which provider is live and how many edits are left today.

import { clientIp } from "@/server/ratelimit";
import { createBudget, fromEnv, GenError, neurons, pngSize } from "@/server/gen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_IN = 511;
const MAX_OUT = 1024;
const MAX_BYTES = 1_500_000;
const budget = createBudget(Number(process.env.DARKROOM_GEN_NEURONS_PER_DAY || 9000), Number(process.env.DARKROOM_GEN_PER_IP_DAY || 15));
if (process.env.DARKROOM_GEN_EXHAUSTED === "1") budget.exhaust();

export async function GET(req: Request) {
  const p = fromEnv();
  const left = budget.left(clientIp(req));
  return Response.json({ provider: p?.name ?? null, model: p?.model ?? null, local: p?.name === "local", ...left });
}

const fail = (e: GenError) => Response.json({ error: e.message, code: e.code }, { status: e.status });

export async function POST(req: Request) {
  const provider = fromEnv();
  if (!provider) return fail(new GenError("config", "Generative fill isn't set up on this server. Removal and looks still work, and the sample photos have prepared results.", 503));
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail(new GenError("bad-request", "Expected a form with the image and the prompt.", 400));
  }
  if (form.get("consent") !== "1") return fail(new GenError("bad-request", "Generative fill sends a crop of the photo to the image model; it needs your OK first.", 400));
  const file = form.get("image");
  const prompt = String(form.get("prompt") ?? "").trim().slice(0, 400);
  const seed = Math.max(0, Math.min(2 ** 31 - 1, Math.floor(Number(form.get("seed") ?? 1)) || 1));
  const width = Math.round(Number(form.get("width")));
  const height = Math.round(Number(form.get("height")));
  if (!(file instanceof Blob) || file.size > MAX_BYTES) return fail(new GenError("bad-request", "The crop is missing or too large.", 400));
  if (!prompt) return fail(new GenError("bad-request", "Say what to put there.", 400));
  if (!(width >= 64 && width <= MAX_OUT && height >= 64 && height <= MAX_OUT)) return fail(new GenError("bad-request", "Output size must be 64–1024 px.", 400));
  const image = new Uint8Array(await file.arrayBuffer());
  const size = pngSize(image);
  if (!size || size.w > MAX_IN || size.h > MAX_IN) return fail(new GenError("bad-request", "The crop must be a PNG under 512×512.", 400));

  const ip = clientIp(req);
  const cost = provider.name === "cloudflare" ? neurons(size.w, size.h, width, height) : 0;
  const no = provider.name === "cloudflare" ? budget.take(ip, cost) : null;
  if (no) return fail(no);
  try {
    const r = await provider.edit({ image, prompt, seed, width, height, signal: req.signal });
    const left = budget.left(ip);
    return new Response(r.png.slice().buffer, {
      headers: {
        "Content-Type": r.type,
        "Cache-Control": "no-store",
        "X-Gen-Provider": provider.name,
        "X-Gen-Model": provider.model,
        "X-Gen-Ms": String(r.ms),
        "X-Gen-Left": String(left.mine),
      },
    });
  } catch (e) {
    const err = e instanceof GenError ? e : new GenError("upstream", "The image model failed.", 502);
    if (err.code !== "quota") budget.refund(ip, cost);
    else budget.exhaust();
    return fail(err);
  }
}
