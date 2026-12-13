// One look request from the browser: stream the rack, guard it, repair once, fall back to a safe rack.
// The same path plays recorded replays (a fake fetch that streams the recorded chunks with their real timing).

import { bindFocus, completeStatements, extractProgram, fallbackRack, guardProgram, healLiteralControls, safeMerge, STREAM_ERROR } from "./program";

export class RetryableError extends Error {}
export class OfflineError extends Error {}

export type GenerateOptions = {
  prompt: string;
  /** the current program (baked with live values) for a follow-up; the reply is a patch merged into it */
  base?: string | null;
  context?: string;
  signal?: AbortSignal;
  onPartial?: (program: string, patch: string) => void;
  onRetry?: (why: string) => void;
  fetcher?: typeof fetch;
  /** fallback hints from the image stats */
  hint?: { ev?: number; temp?: number };
};

export type GenerateResult = {
  program: string;
  patch: string;
  retried: boolean;
  problems: string[];
  ms: number;
  fallback: boolean;
  /** model calls this request made (0 for replays) */
  calls: number;
};

const REQUEST_MS = 100_000;

export async function generate(o: GenerateOptions): Promise<GenerateResult> {
  const t0 = Date.now();
  const doFetch = o.fetcher ?? fetch;
  const base = o.base ?? "";
  let calls = 0;
  const attempt = async (retry?: string): Promise<{ program: string; patch: string; problems: string[] }> => {
    const ctrl = new AbortController();
    const cancel = () => ctrl.abort();
    o.signal?.addEventListener("abort", cancel);
    const timer = setTimeout(cancel, REQUEST_MS);
    let raw = "";
    let frame = 0;
    const flush = () => {
      frame = 0;
      const prog = extractProgram(raw);
      if (base) {
        const patch = completeStatements(prog);
        o.onPartial?.(safeMerge(base, patch), patch);
      } else o.onPartial?.(prog, prog);
    };
    try {
      const res = await doFetch("/api/look", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: o.prompt, current: base || undefined, context: o.context, retry }),
        signal: ctrl.signal,
      });
      if (res.status === 503) throw new OfflineError((await res.json().catch(() => null))?.error ?? "No live model.");
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error ?? "Something went wrong.");
      calls += Number(res.headers.get("X-Model-Call") ? 1 : 0);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        raw += decoder.decode(value, { stream: true });
        if (raw.includes(STREAM_ERROR)) break;
        if (!frame && o.onPartial) frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame(flush) : (flush(), 0);
      }
      if (frame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
      if (raw.includes(STREAM_ERROR)) throw new RetryableError(raw.includes(`${STREAM_ERROR}timeout`) ? "The model took too long to answer." : "The model stopped in the middle of its reply.");
      const patch = extractProgram(raw);
      // the commonest slip (a control bound to a literal) is fixed here, without another model call
      const program = bindFocus(healLiteralControls(base ? safeMerge(base, patch) : patch).program);
      const g = guardProgram(program);
      if (g.fatal) throw new RetryableError(g.problems.join("\n") || g.fatal);
      o.onPartial?.(program, patch);
      return { program, patch, problems: g.problems };
    } catch (err) {
      if (ctrl.signal.aborted && !o.signal?.aborted) throw new RetryableError("The model took too long to answer.");
      throw err;
    } finally {
      clearTimeout(timer);
      o.signal?.removeEventListener("abort", cancel);
    }
  };
  const fallback = (why: string[]): GenerateResult => {
    const program = base || fallbackRack(o.hint);
    return { program, patch: "", retried: true, problems: why, ms: Date.now() - t0, fallback: true, calls };
  };

  let first: { program: string; patch: string; problems: string[] };
  try {
    first = await attempt();
  } catch (err) {
    if (o.signal?.aborted || err instanceof OfflineError || !(err instanceof RetryableError)) throw err;
    o.onRetry?.(err.message);
    try {
      const second = await attempt(err.message);
      return { ...second, retried: true, ms: Date.now() - t0, fallback: false, calls };
    } catch (err2) {
      if (o.signal?.aborted || err2 instanceof OfflineError) throw err2;
      return fallback([err.message, err2 instanceof Error ? err2.message : String(err2)]);
    }
  }
  if (!first.problems.length) return { ...first, retried: false, ms: Date.now() - t0, fallback: false, calls };
  // it renders, but parts are wrong: one repair round with the guard's messages
  o.onRetry?.(first.problems.join("\n"));
  try {
    const second = await attempt(first.problems.join("\n"));
    const better = second.problems.length <= first.problems.length ? second : first;
    return { ...better, retried: true, ms: Date.now() - t0, fallback: false, calls };
  } catch {
    return { ...first, retried: true, ms: Date.now() - t0, fallback: false, calls };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Replays

export type Recording = { prompt: string; chunks: [number, string][] };

/** A fetch that answers /api/look with a recorded reply, chunk by chunk, at the recorded times. */
export function replayFetcher(rec: Recording, speed = 1): typeof fetch {
  return (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const signal = init?.signal;
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        const t0 = performance.now();
        for (const [t, text] of rec.chunks) {
          const wait = t / speed - (performance.now() - t0);
          if (wait > 0) await new Promise((r) => setTimeout(r, wait));
          if (signal?.aborted) break;
          controller.enqueue(encoder.encode(text));
        }
        controller.close();
      },
    });
    return new Response(body, { status: 200, headers: { "Content-Type": "text/plain" } });
  }) as typeof fetch;
}
