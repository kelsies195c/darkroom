// POST /api/look: streams one rack (OpenUI Lang) from an OpenAI-compatible model. Server-side only: the key never
// reaches the browser, and only text goes out (the request, the image stats, the current program). No pixels.

process.env.OPENUI_TELEMETRY_DISABLED ??= "1";

import { appendFile, mkdir } from "node:fs/promises";
import { buildSystemPrompt } from "@/rack/prompt";
import { STREAM_ERROR } from "@/rack/program";
import { clientIp, createLimiter } from "@/server/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_PROMPT = 300;
const MAX_PROGRAM = 9_000;
const MAX_CONTEXT = 2_000;
const TOTAL_MS = 90_000;
const IDLE_MS = 30_000;

const limiter = createLimiter(Number(process.env.DARKROOM_LIMIT_PER_IP_HOUR || 30), Number(process.env.DARKROOM_LIMIT_PER_HOUR || 300));
let calls = 0;

export async function GET() {
  return Response.json({ live: Boolean(process.env.OPENUI_LLM_API_BASE && process.env.OPENUI_LLM_API_KEY) });
}

export async function POST(req: Request) {
  const base = process.env.OPENUI_LLM_API_BASE;
  const key = process.env.OPENUI_LLM_API_KEY;
  if (!base || !key) return Response.json({ error: "No live model on this server. Try a replayed look or a saved look.", offline: true }, { status: 503 });

  let body: { prompt?: unknown; current?: unknown; context?: unknown; retry?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const prompt = typeof body.prompt === "string" ? body.prompt.trim().slice(0, MAX_PROMPT) : "";
  if (!prompt) return Response.json({ error: "Ask for a look." }, { status: 400 });
  const busy = limiter.check(clientIp(req));
  if (busy) return Response.json({ error: busy }, { status: 429 });
  const current = typeof body.current === "string" ? body.current.slice(0, MAX_PROGRAM) : "";
  const context = typeof body.context === "string" ? body.context.slice(0, MAX_CONTEXT) : "";
  const retry = typeof body.retry === "string" ? body.retry.slice(0, 1500) : "";

  const ask = retry ? `${prompt}\n\n(Your previous reply could not be used:\n${retry}\nWrite it again, following the rules.)` : prompt;
  const fill = Boolean(process.env.DARKROOM_GEN_URL);
  // said next to the request too: the system rule alone was not always enough to stop a fill op
  const noFill = fill ? "" : 'NOTE: no local GPU here, so no gen op with kind "fill". For a fill request, build the look part and use the Rack note the rules give.';
  const user = [context && `IMAGE CONTEXT:\n${context}`, current && `CURRENT rack program:\n${current}`, noFill, `Request: ${ask}`].filter(Boolean).join("\n\n");

  const abort = new AbortController();
  const total = setTimeout(() => abort.abort(), TOTAL_MS);
  req.signal.addEventListener("abort", () => abort.abort());
  let upstream: Response;
  try {
    upstream = await fetch(`${base.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: process.env.OPENUI_LLM_MODEL,
        stream: true,
        temperature: 0.3,
        max_tokens: 2400,
        messages: [
          { role: "system", content: buildSystemPrompt({ edit: Boolean(current), fill }) },
          { role: "user", content: user },
        ],
      }),
      signal: abort.signal,
    });
  } catch {
    clearTimeout(total);
    return Response.json({ error: "The model is unavailable right now. Try again in a moment." }, { status: 502 });
  }
  if (!upstream.ok || !upstream.body) {
    clearTimeout(total);
    console.error(`[darkroom] model request failed (${upstream.status})`);
    return Response.json({ error: "The model is unavailable right now. Try again in a moment." }, { status: 502 });
  }
  const n = ++calls;
  const started = Date.now();
  console.info(`[darkroom] model call #${n}${current ? " (follow-up)" : ""}${retry ? " (repair)" : ""}: ${prompt.slice(0, 80)}`);
  const record = process.env.DARKROOM_RECORD_DIR;
  const chunks: [number, string][] = [];

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const reader = upstream.body.getReader();
  const out = new ReadableStream<Uint8Array>({
    async start(controller) {
      let idle = setTimeout(() => abort.abort(), IDLE_MS);
      let buf = "";
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          clearTimeout(idle);
          idle = setTimeout(() => abort.abort(), IDLE_MS);
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) {
            const data = line.startsWith("data:") ? line.slice(5).trim() : "";
            if (!data || data === "[DONE]") continue;
            try {
              const text = JSON.parse(data).choices?.[0]?.delta?.content;
              if (text) {
                if (record) chunks.push([Date.now() - started, text]);
                controller.enqueue(encoder.encode(text));
              }
            } catch {
              // keep-alive or a partial line
            }
          }
        }
        console.info(`[darkroom] reply #${n} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
        if (record) {
          await mkdir(record, { recursive: true });
          await appendFile(`${record}/calls.jsonl`, `${JSON.stringify({ prompt, follow: Boolean(current), retry: Boolean(retry), current, context, chunks })}\n`);
        }
      } catch (err) {
        console.error(`[darkroom] reply #${n} failed mid-stream: ${abort.signal.aborted ? "timeout" : err instanceof Error ? err.message : String(err)}`);
        controller.enqueue(encoder.encode(`\n${STREAM_ERROR}${abort.signal.aborted ? "timeout" : "provider"}\n`));
      } finally {
        clearTimeout(idle);
        clearTimeout(total);
        controller.close();
      }
    },
    cancel() {
      abort.abort();
    },
  });
  return new Response(out, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no", "X-Model-Call": String(n) } });
}
