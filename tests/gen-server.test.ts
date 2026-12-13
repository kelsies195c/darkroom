import { describe, expect, it } from "vitest";
import { cloudflare, createBudget, fromEnv, GenError, local, neurons, pngSize, tiles, TYPICAL } from "@/server/gen";

// a 1×1 PNG header is enough for pngSize; providers never decode the bytes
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

describe("cloudflare provider (mocked fetch, no network)", () => {
  it("sends a multipart edit and reads a base64 image", async () => {
    const seen: { url?: string; body?: FormData }[] = [];
    const p = cloudflare("acct", "tok", mock(() => Response.json({ success: true, result: { image: Buffer.from("PNGDATA").toString("base64") } }), seen));
    const r = await p.edit(req);
    expect(Buffer.from(r.png).toString()).toBe("PNGDATA");
    expect(seen[0].url).toContain("/accounts/acct/ai/run/@cf/black-forest-labs/flux-2-klein-4b");
    expect(seen[0].body?.get("prompt")).toBe("a sunset sky");
    expect(seen[0].body?.get("input_image_0")).toBeInstanceOf(Blob);
    expect(seen[0].body?.get("seed")).toBe("7");
  });
  it("also takes raw image bytes", async () => {
    const p = cloudflare("a", "t", mock(() => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } })));
    expect([...(await p.edit(req)).png]).toEqual([1, 2, 3]);
  });
  it("tells a used-up daily allocation (3036) from a busy model", async () => {
    const quota = cloudflare("a", "t", mock(() => new Response(JSON.stringify({ errors: [{ code: 3036, message: "You have used up your daily free allocation" }] }), { status: 429 })));
    await expect(quota.edit(req)).rejects.toMatchObject({ code: "quota", status: 429 });
    const busy = cloudflare("a", "t", mock(() => new Response(JSON.stringify({ errors: [{ code: 3040 }] }), { status: 429 })));
    await expect(busy.edit(req)).rejects.toMatchObject({ code: "busy" });
  });
  it("times out", async () => {
    const hang = (async (_u: string, init?: RequestInit) =>
      new Promise<Response>((_, rej) => init?.signal?.addEventListener("abort", () => rej(init.signal!.reason)))) as unknown as typeof fetch;
    await expect(cloudflare("a", "t", hang, 30).edit(req)).rejects.toMatchObject({ code: "timeout", status: 504 });
  });
  it("a missing image is an error, not a silent fallback", async () => {
    await expect(cloudflare("a", "t", mock(() => Response.json({ success: true, result: {} }))).edit(req)).rejects.toBeInstanceOf(GenError);
  });
});

describe("local provider and env", () => {
  it("reads sd-server's OpenAI-style reply", async () => {
    const p = local("http://x", mock(() => Response.json({ data: [{ b64_json: Buffer.from("OK").toString("base64") }] })));
    expect(Buffer.from((await p.edit(req)).png).toString()).toBe("OK");
  });
  it("picks the provider from env, never without a token", () => {
    expect(fromEnv({})).toBeNull();
    expect(fromEnv({ CLOUDFLARE_ACCOUNT_ID: "a" })).toBeNull();
    expect(fromEnv({ CLOUDFLARE_ACCOUNT_ID: "a", CLOUDFLARE_API_TOKEN: "t" })?.name).toBe("cloudflare");
    expect(fromEnv({ DARKROOM_GEN_PROVIDER: "local" })?.name).toBe("local");
  });
});

describe("daily budget", () => {
  it("prices edits by 512² tiles", () => {
    expect(tiles(496, 496)).toBe(1);
    expect(tiles(992, 744)).toBe(4);
    expect(neurons(496, 496, 992, 992)).toBeCloseTo(5.37 + 4 * 26.05, 5);
    // ≈ 91 typical edits in the free 10,000 neurons
    expect(Math.floor(10_000 / TYPICAL)).toBe(91);
  });
  it("caps the day and each visitor, and resets at 00:00 UTC", () => {
    const b = createBudget(TYPICAL * 3, 2);
    const t = Date.UTC(2026, 11, 13, 23, 0);
    expect(b.take("a", TYPICAL, t)).toBeNull();
    expect(b.take("a", TYPICAL, t)).toBeNull();
    expect(b.take("a", TYPICAL, t)?.code).toBe("quota"); // per visitor
    expect(b.take("b", TYPICAL, t)).toBeNull();
    expect(b.take("c", TYPICAL, t)?.code).toBe("quota"); // the day
    expect(b.left("c", t).edits).toBe(0);
    expect(b.left("c", t).resetsAt).toBe("2026-12-14T00:00:00.000Z");
    expect(b.take("c", TYPICAL, Date.UTC(2026, 11, 14, 0, 1))).toBeNull();
  });
  it("refunds a failed edit", () => {
    const b = createBudget(TYPICAL * 2, 5);
    b.take("a", TYPICAL);
    b.refund("a", TYPICAL);
    expect(b.left("a").edits).toBe(2);
  });
});

it("reads a PNG's size from its header", () => {
  expect(pngSize(png(511, 384))).toEqual({ w: 511, h: 384 });
  expect(pngSize(new Uint8Array(40))).toBeNull();
});
