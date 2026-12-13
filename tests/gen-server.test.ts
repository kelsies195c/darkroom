import { describe, expect, it } from "vitest";
import { fromEnv, GenError, local, pngSize, serial } from "@/server/gen";

// a PNG header is enough for pngSize; the client never decodes the bytes
const png = (w: number, h: number) => {
  const b = new Uint8Array(33);
  b.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
};
const req = { image: png(400, 300), prompt: "a sunset sky", seed: 7, width: 800, height: 600 };
const mock = (res: () => Response | Promise<Response>, seen: { url?: string; body?: FormData }[] = []) =>
  (async (url: string, init?: RequestInit) => {
    seen.push({ url, body: init?.body as FormData });
    return res();
  }) as unknown as typeof fetch;

describe("the local endpoint client (mocked fetch, no network)", () => {
  it("sends one image edit with the seed and reads the image back", async () => {
    const seen: { url?: string; body?: FormData }[] = [];
    const r = await local("http://gpu:7861/", mock(() => Response.json({ data: [{ b64_json: Buffer.from("PNGDATA").toString("base64") }] }), seen)).edit(req);
    expect(Buffer.from(r.png).toString()).toBe("PNGDATA");
    expect(seen[0].url).toBe("http://gpu:7861/v1/images/edits");
    expect(seen[0].body?.get("prompt")).toBe("a sunset sky");
    expect(seen[0].body?.get("size")).toBe("800x600");
    expect(JSON.parse(String(seen[0].body?.get("extra_args"))).seed).toBe(7);
  });

  it("an endpoint that isn't running gives the run-it-locally message", async () => {
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const e = await local("http://gpu:7861", down).edit(req).catch((x) => x);
    expect(e).toBeInstanceOf(GenError);
    expect(e.code).toBe("no-endpoint");
    expect(e.message).toMatch(/Run it locally/);
  });

  it("times out", async () => {
    const slow = ((_: string, init?: RequestInit) =>
      new Promise((_r, rej) => init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))))) as unknown as typeof fetch;
    const e = await local("http://gpu:7861", slow, 30).edit(req).catch((x) => x);
    expect(e.code).toBe("timeout");
  });

  it("a failed or empty reply is an error, never a silent fallback", async () => {
    expect((await local("http://g", mock(() => new Response("boom", { status: 500 }))).edit(req).catch((x) => x)).code).toBe("upstream");
    expect((await local("http://g", mock(() => Response.json({ data: [] }))).edit(req).catch((x) => x)).code).toBe("upstream");
  });

  it("is used only when DARKROOM_GEN_URL is set", () => {
    expect(fromEnv({})).toBeNull();
    expect(fromEnv({ DARKROOM_GEN_URL: "http://127.0.0.1:7861" })?.url).toBe("http://127.0.0.1:7861");
  });
});

describe("helpers", () => {
  it("runs GPU jobs one at a time, and a failure doesn't block the next", async () => {
    const q = serial();
    const log: string[] = [];
    const job = (n: string, ms: number, fail = false) => () =>
      new Promise<string>((res, rej) =>
        setTimeout(() => {
          log.push(n);
          fail ? rej(new Error(n)) : res(n);
        }, ms),
      );
    const all = await Promise.allSettled([q(job("a", 30)), q(job("b", 5, true)), q(job("c", 1))]);
    expect(log).toEqual(["a", "b", "c"]);
    expect(all.map((x) => x.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
  });
  it("reads a PNG's size", () => {
    expect(pngSize(png(496, 320))).toEqual({ w: 496, h: 320 });
    expect(pngSize(new Uint8Array(40))).toBeNull();
  });
});
