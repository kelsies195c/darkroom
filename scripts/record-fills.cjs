// Records the content edits (fills and removals) of the gen looks in scripts/replays.json on the local GPU, so the
// hosted demo can replay real results (labelled as recorded) without running any model. For each look: play its recorded text-model reply (?replay=id, 0 model
// calls), let every fill run on the local endpoint, make 4 versions of each, play the follow-ups, then save every
// result to public/recorded/ (patch .webp, mask .png) and public/recorded/index.json.
// Needs PLAYWRIGHT_MODULE, a dev server with DARKROOM_GEN_URL (scripts/gen-local.sh) and the browser models served
// locally (scripts/serve-models.mjs + NEXT_PUBLIC_DARKROOM_MODEL_BASE).
const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
const fs = require("fs");
const LOOKS = require("./replays.json").filter((l) => l.gen);
const url = process.env.DARKROOM_URL || "http://localhost:3210";
const OUT = "public/recorded";
const only = process.env.ONLY ? process.env.ONLY.split(",") : null;

const settled = (page) =>
  page.waitForFunction(
    () => {
      const s = window.__darkroomGen?.snapshot();
      return s && s.layers.length > 0 && s.layers.every((l) => !["waiting", "working"].includes(l.status) && l.variations.every((v) => v.status !== "waiting"));
    },
    null,
    { timeout: 600000, polling: 1000 },
  );

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const index = fs.existsSync(`${OUT}/index.json`) ? JSON.parse(fs.readFileSync(`${OUT}/index.json`, "utf8")) : [];
  const browser = await chromium.launch({ headless: true, args: ["--mute-audio", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  for (const look of LOOKS.filter((l) => !only || only.includes(l.id))) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${url}/?replay=${look.id}&fresh`, { waitUntil: "load", timeout: 120000 });
    await page.waitForSelector(".rack-foot", { timeout: 120000 });
    await settled(page);
    const layers = await page.evaluate(() => window.__darkroomGen.snapshot().layers.filter((l) => l.status === "done" && l.source === "local").map((l) => ({ i: l.spec.i, kind: l.spec.kind, seed: l.spec.seed })));
    const fills = layers.filter((l) => l.kind === "fill");
    if (!layers.length) {
      console.log(look.id, "nothing made on the local GPU");
      await page.close();
      continue;
    }
    for (const f of fills) await page.evaluate(({ i, seed }) => window.__darkroomGen.variations(i, [seed, seed + 101, seed + 102, seed + 103]), f);
    await settled(page);
    for (const prompt of look.follow || []) {
      await page.fill(".ask input", prompt);
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => !document.querySelector(".lamp[data-on]"), null, { timeout: 120000 });
      await page.waitForTimeout(1500);
      await settled(page);
    }
    // the area chips each layer found, recorded with its result (the hosted demo doesn't scan)
    const chips = await page.evaluate(() => window.__darkroomGen.snapshot().layers.map((l) => ({ kind: l.spec.kind, mask: l.spec.mask, chips: l.chips.map(({ id, word, area }) => ({ id, word, area })) })));
    const results = await page.evaluate(async () => {
      const enc = async (w, h, rgba, type) => {
        const c = new OffscreenCanvas(w, h);
        c.getContext("2d").putImageData(new ImageData(rgba, w, h), 0, 0);
        const b = await c.convertToBlob(type === "image/webp" ? { type, quality: 0.9 } : { type });
        return Array.from(new Uint8Array(await b.arrayBuffer()));
      };
      const out = [];
      for (const d of window.__darkroomGen.localFills()) {
        const m = new Uint8ClampedArray(d.mask.w * d.mask.h * 4);
        for (let i = 0; i < d.mask.data.length; i++) m.set([d.mask.data[i], d.mask.data[i], d.mask.data[i], 255], i * 4);
        out.push({ spec: d.spec, rect: d.rect, ms: d.ms, patch: await enc(d.patch.w, d.patch.h, new Uint8ClampedArray(d.patch.data), "image/webp"), mask: await enc(d.mask.w, d.mask.h, m, "image/png") });
      }
      return out;
    });
    for (const r of results) {
      const file = `${look.id}-${r.spec.seed}-${require("crypto").createHash("sha1").update(`${r.spec.mask}|${r.spec.prompt}`).digest("hex").slice(0, 8)}`;
      fs.writeFileSync(`${OUT}/${file}.webp`, Buffer.from(r.patch));
      fs.writeFileSync(`${OUT}/${file}-mask.png`, Buffer.from(r.mask));
      const found = chips.find((c) => c.kind === r.spec.kind && c.mask === r.spec.mask)?.chips ?? [];
      const entry = { sample: look.sample, kind: r.spec.kind, mask: r.spec.mask, prompt: r.spec.prompt, seed: r.spec.seed, file, rect: r.rect, ms: r.ms, ...(found.length ? { chips: found } : {}) };
      const at = index.findIndex((e) => e.file === file);
      if (at >= 0) index[at] = entry;
      else index.push(entry);
      console.log(look.id, "|", r.spec.seed, "|", r.spec.prompt.slice(0, 60), "|", r.ms, "ms");
    }
    fs.writeFileSync(`${OUT}/index.json`, `${JSON.stringify(index, null, 1)}\n`);
    await page.close();
  }
  await browser.close();
})();
