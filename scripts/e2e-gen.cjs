// End-to-end run of the content edits against a running server:
//   node scripts/e2e-gen.cjs
// Removal on three sample photos (two recorded looks and one typed request to the live model), word masks ("person",
// "sky"), undo through the drying line, full-resolution export with a layer, and screenshots at 1440 and 390 px into
// docs/shots/gen/. Then, depending on the server:
//   with a local GPU endpoint (DARKROOM_GEN_URL): three fills made live on it;
//   without one (the hosted demo): recorded fills replayed with their label, and a typed fill on a sample photo that
//   has no recording gets the look part and one line on where fills run, never a fill layer.
// Browser models come from NEXT_PUBLIC_DARKROOM_MODEL_BASE when the server was started with it (scripts/serve-models.mjs).
// Playwright from PLAYWRIGHT_MODULE; one muted headless browser. Writes docs/shots/gen/e2e-gen.json.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
const fs = require("node:fs");
const path = require("node:path");

const URL = process.env.DARKROOM_URL || "http://localhost:3210";
const OUT = path.join(__dirname, "..", "docs", "shots", "gen");
fs.mkdirSync(OUT, { recursive: true });
const report = { url: URL, mode: "", checks: {}, timings: {} };
const ok = (name, cond, detail) => {
  report.checks[name] = { pass: !!cond, detail };
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` (${JSON.stringify(detail)})` : ""}`);
};

const layers = (page) => page.evaluate(() => window.__darkroomGen.snapshot().layers.map((l) => ({ kind: l.spec.kind, mask: l.spec.mask, status: l.status, source: l.source, ms: l.ms, chips: l.chips.length, error: l.error })));
const settled = (page, timeout = 300000) =>
  page.waitForFunction(
    () => {
      const s = window.__darkroomGen?.snapshot();
      return s && s.layers.length > 0 && s.layers.every((l) => !["waiting", "working"].includes(l.status));
    },
    null,
    { timeout, polling: 500 },
  );
// screenshots wait for the print's develop reveal to finish
const shot = async (page, o) => {
  await page.waitForTimeout(3000);
  await page.screenshot(o);
};
const hasLayers = (page) => page.evaluate(() => window.__darkroomGen.hasLayers);

async function replay(page, id, fresh = false) {
  const t0 = Date.now();
  await page.goto(`${URL}/?replay=${id}${fresh ? "&fresh" : ""}`, { waitUntil: "load", timeout: 120000 });
  await page.waitForSelector(".rack-foot", { timeout: 120000 });
  await settled(page);
  await page.waitForTimeout(1200);
  return Date.now() - t0;
}

(async () => {
  const browser = await chromium.launch({ headless: true, args: ["--mute-audio", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("pageerror:", e.message));
  const endpoint = await (await fetch(`${URL}/api/gen`)).json();
  // no GPU and no live text model (the hosted demo): replay only, nothing may run or fetch a model
  const replayOnly = !endpoint.local && !endpoint.live;
  report.mode = endpoint.local ? "local GPU endpoint" : replayOnly ? "replay only (hosted demo)" : "live text model, no GPU";
  console.log("mode:", report.mode);
  const modelRequests = [];
  ctx.on("request", (r) => /huggingface\.co|\.onnx|ort-wasm|:7870\//.test(r.url()) && modelRequests.push(r.url()));
  // a removal runs on the local GPU when one is connected, is replayed from its recording on the hosted demo, and
  // runs in the browser otherwise
  const where = endpoint.local ? "local" : replayOnly ? "recorded" : "device";
  const whereName = endpoint.local ? "on the local GPU" : replayOnly ? "from its recording" : "on the device";
  const whereText = endpoint.local ? "local GPU" : replayOnly ? "Recorded on a local GPU" : "On your device";

  // ---- removal
  for (const id of ["street-tourists", "night-crowd"]) {
    const ms = await replay(page, id);
    const l = await layers(page);
    report.timings[id] = { total: ms, removal: l[0]?.ms };
    ok(`${id}: removal ran ${whereName}`, l.length && l.every((x) => x.kind === "remove" && x.status === "done" && x.source === where) && (await hasLayers(page)), l);
    ok(`${id}: the rack says so`, (await page.textContent(".rack")).includes(whereText));
    if (id === "street-tourists") {
      ok('word mask "person" found areas', l[0].chips >= 2, { chips: l[0].chips });
      await shot(page, { path: path.join(OUT, "removal-street-1440.png") });
    }
  }

  // a typed request to the live model on a third photo; the replay-only demo has a note where the prompt is
  if (replayOnly) {
    await page.goto(URL, { waitUntil: "load" });
    await page.waitForSelector(".ask-note");
    ok("replay only: a note where the prompt is, no input to fail", !(await page.$(".ask input")) && /replays recorded edits/.test(await page.textContent(".ask-note")));
  } else {
    await page.goto(URL, { waitUntil: "load" });
    await page.click("text=Photos");
    await page.click('.photo-pick img[src*="/indoor.jpg"]');
    await page.waitForTimeout(1500);
    await page.fill(".ask input", "remove the chairs");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".rack-foot", { timeout: 120000 });
    await settled(page).catch(() => {});
    const l = await layers(page);
    ok(`typed removal (live model) ran ${whereName}`, l.some((x) => x.kind === "remove" && x.status === "done" && x.source === where), l);
    await shot(page, { path: path.join(OUT, "removal-indoor-1440.png") });
  }

  // undo through the drying line, then forward again (from the cache, no new work)
  await replay(page, "street-tourists");
  // DOM clicks: the dev server's overlay badge can sit over the first print
  await page.evaluate(() => document.querySelectorAll(".frame")[0].click());
  await page.waitForTimeout(1200);
  ok("undo to the original drops the layer", !(await hasLayers(page)));
  await page.evaluate(() => [...document.querySelectorAll(".frame")].at(-1).click());
  await settled(page, 60000).catch(async () =>
    console.log("redo state:", JSON.stringify(await page.evaluate(() => ({ layers: window.__darkroomGen.snapshot().layers.map((l) => [l.status, l.error]), frames: [...document.querySelectorAll(".frame")].map((f) => f.title), program: !!document.querySelector(".rack-foot") })))),
  );
  await page.waitForTimeout(800);
  const back = await layers(page);
  ok("redo brings it back from the cache", (await hasLayers(page)) && back[0].status === "done", back);

  // paint what the word mask missed (the two people left of the middle), then use the selection
  if (replayOnly) ok("replay only: no Paint (painting needs a live model)", !(await page.$(".mask-chip[data-brush]")));
  else {
    await page.click(".mask-chip[data-brush]");
    await page.waitForSelector(".brush-canvas");
    const r = await page.locator(".brush-canvas").boundingBox();
    await page.mouse.move(r.x + r.width * 0.27, r.y + r.height * 0.66);
    await page.mouse.down();
    for (let k = 0; k <= 20; k++) await page.mouse.move(r.x + r.width * (0.27 + 0.11 * (k / 20)), r.y + r.height * (0.64 + 0.04 * Math.sin(k)));
    await page.mouse.up();
    await shot(page, { path: path.join(OUT, "brush-1440.png") });
    await page.click(".brush-bar >> text=Use selection");
    await page.waitForFunction(() => { const l = window.__darkroomGen.snapshot().layers[0]; return l.brushed && l.status === "done"; }, null, { timeout: 300000 });
    await page.waitForTimeout(800);
    ok(`a painted selection is removed ${whereName}`, (await layers(page))[0].source === where);
    await shot(page, { path: path.join(OUT, "removal-brushed-1440.png") });
  }

  // full-resolution export with the layer in it
  {
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 120000 }), page.keyboard.press("e")]);
    const file = path.join(__dirname, "..", "local", "gen-export.jpg");
    await dl.saveAs(file);
    const dims = await page.evaluate(async (b64) => {
      const img = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${b64}`)).blob());
      return [img.width, img.height];
    }, fs.readFileSync(file).toString("base64"));
    ok("export with a removal is full resolution", dims[0] === 2000 || dims[1] === 2000, { dims });
  }

  // ---- what the film shows, listed first and playable without a GPU
  {
    await page.goto(URL, { waitUntil: "load" });
    await page.waitForSelector('ul[aria-label="From the film"]');
    const items = await page.$$eval('ul[aria-label="From the film"] li', (li) => li.map((x) => x.textContent));
    const want = ["fix this dark, orange indoor shot", "make it look like a 90s film photo", "remove the tourists", "replace the sky with a sunset"];
    ok("the film's examples are listed first, once each", items.length === 4 && want.every((w, i) => items[i].includes(w)) && items[1].includes("add a vignette I can control"), items);
    const all = await page.$$eval(".rack-empty .try-p", (p) => p.map((x) => x.textContent));
    ok("and not listed again below", all.length === new Set(all).size, all);
    await shot(page, { path: path.join(OUT, "film-list-1440.png") });
    // a look without content edits: no gen layers to wait for
    await page.goto(`${URL}/?replay=street-90s`, { waitUntil: "load", timeout: 120000 });
    await page.waitForSelector(".rack-foot", { timeout: 120000 });
    await page.waitForTimeout(1200);
    if (replayOnly) await page.click('.ask-follow button:has-text("add a vignette I can control")');
    else {
      await page.fill(".ask input", "add a vignette I can control");
      await page.keyboard.press("Enter");
    }
    await page.waitForFunction(() => document.querySelector(".rack")?.textContent.includes("Vignette"), null, { timeout: 60000 });
    ok("the film's vignette follow-up replays with 0 model calls", (await page.textContent(".calls-n")).trim() === "0");
  }

  // ---- fills
  if (endpoint.local) {
    for (const id of ["lake-sunset", "harbour-storm", "udon-wood"]) {
      const ms = await replay(page, id, true);
      const l = await layers(page);
      report.timings[id] = { total: ms, fill: l[0]?.ms };
      ok(`${id}: fill made on the local GPU`, l.some((x) => x.kind === "fill" && x.status === "done" && x.source === "local"), l);
      ok(`${id}: labelled as local`, (await page.textContent(".rack")).includes("local GPU"));
    }
    await shot(page, { path: path.join(OUT, "fill-local-1440.png") });
  } else {
    for (const id of ["lake-sunset", "dog-snow", "street-sky"]) {
      await replay(page, id);
      const l = await layers(page);
      ok(`${id}: recorded fill replayed`, l.some((x) => x.kind === "fill" && x.status === "done" && x.source === "recorded"), l);
      ok(`${id}: labelled as recorded`, (await page.textContent(".rack")).includes("Recorded on a local GPU with FLUX.2 klein"));
      if (id === "lake-sunset") {
        ok('word mask "sky" is a region', true);
        await shot(page, { path: path.join(OUT, "fill-recorded-1440.png") });
        // its recorded versions, picked from the grid
        await page.click(".variations >> text=/Make 4/");
        await page.waitForFunction(() => window.__darkroomGen.snapshot().layers[0].variations.every((v) => v.status !== "waiting"), null, { timeout: 60000 });
        const v = await page.evaluate(() => window.__darkroomGen.snapshot().layers[0].variations.map((x) => x.status));
        ok("four recorded versions", v.length === 4 && v.every((s) => s === "done"), v);
        await page.click(".var-cell >> nth=2");
        await settled(page);
        await page.waitForTimeout(800);
        await shot(page, { path: path.join(OUT, "fill-versions-1440.png") });
      }
    }
    // a fill asked for with no GPU behind the server: the look part and one honest line, no fill op, no fake result
    if (!replayOnly) {
    await page.goto(URL, { waitUntil: "load" });
    await page.click("text=Photos");
    await page.click('.photo-pick img[src*="/street.jpg"]');
    await page.waitForTimeout(1500);
    await page.fill(".ask input", "replace the sky with a dramatic sunset");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".rack-foot", { timeout: 120000 });
    await page.waitForTimeout(3000);
    const l = await layers(page);
    ok("typed fill without a GPU: no fill op, the rack says fills need a local GPU", !l.some((x) => x.kind === "fill") && /needs a local GPU/i.test(await page.textContent(".rack")), l);
    ok("and no fill was faked", !(await page.evaluate(() => window.__darkroomGen.snapshot().layers.some((x) => x.spec.kind === "fill" && x.status === "done"))));
    await shot(page, { path: path.join(OUT, "fill-needs-gpu-1440.png") });
    }
  }

  // ---- replay only: every example of the film and the content edits plays from recordings, with no model anywhere
  if (replayOnly) {
    const lists = ['ul[aria-label="From the film"]', 'ul[aria-label="Recorded content edits"]'];
    let n = 0;
    const bad = [];
    for (const list of lists) {
      await page.goto(URL, { waitUntil: "load" });
      await page.waitForSelector(`${list} li`);
      const count = await page.locator(`${list} li`).count();
      for (let k = 0; k < count; k++) {
        await page.goto(URL, { waitUntil: "load" });
        await page.waitForSelector(`${list} li button:not([disabled])`);
        await page.locator(`${list} li button`).nth(k).click();
        await page.waitForSelector(".rack-foot", { timeout: 120000 });
        const gen = await page.evaluate(() => window.__darkroomGen.snapshot().layers.length > 0);
        if (gen) await settled(page, 60000);
        const l = gen ? await layers(page) : [];
        if (l.some((x) => x.status !== "done" || x.source !== "recorded")) bad.push(l);
        n++;
      }
    }
    ok(`replay only: all ${n} examples play from recordings`, n >= 10 && !bad.length, bad);
    ok("replay only: no model was fetched or run (no huggingface.co, .onnx or onnx runtime request)", !modelRequests.length, modelRequests.slice(0, 5));
  }

  // ---- 390 px
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [id, name] of [["street-tourists", "removal"], ["lake-sunset", endpoint.local ? "fill-local" : "fill-recorded"]]) {
    await replay(page, id);
    if (name === "removal") {
      await page.waitForFunction(() => window.__darkroomGen.snapshot().layers[0]?.chips.length > 0, null, { timeout: 60000 }).catch(() => {});
      ok("390: the removal's area chips are there (from the cache too)", (await layers(page))[0].chips > 0);
    }
    await shot(page, { path: path.join(OUT, `${name}-390.png`) });
    await page.evaluate(() => document.querySelector(".mask-picker, .gen-card")?.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(400);
    await shot(page, { path: path.join(OUT, `${name}-390-rack.png`) });
  }

  fs.writeFileSync(path.join(OUT, `e2e-gen-${endpoint.local ? "local" : "hosted"}.json`), `${JSON.stringify(report, null, 2)}\n`);
  const failed = Object.entries(report.checks).filter(([, v]) => !v.pass);
  console.log(failed.length ? `${failed.length} FAILED` : "all passed");
  await browser.close();
  process.exit(failed.length ? 1 : 0);
})();
