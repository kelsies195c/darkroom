// End-to-end run against a running server (production build recommended):
//   node scripts/e2e.cjs [--live]
// Plays every recorded look at 1440 and 390 px (start / mid-stream / finished shots into docs/shots/), drives a
// knob and measures frame times, checks follow-up, undo, save look, apply, batch and export, and with --live asks the
// live model for four looks. Writes docs/shots/e2e.json. Playwright from DARKROOM_PLAYWRIGHT; one muted browser.
const { chromium } = require(process.env.DARKROOM_PLAYWRIGHT);
const fs = require("node:fs");
const path = require("node:path");
// pure looks; the content edits have their own run (scripts/e2e-gen.cjs)
const LOOKS = require("../src/data/replays.json").filter((r) => !r.chunks.map((c) => c[1]).join("").includes('op: "gen"'));

const URL = process.env.DARKROOM_URL || "http://localhost:3210";
const OUT = path.join(__dirname, "..", "docs", "shots");
const LIVE = process.argv.includes("--live");
fs.mkdirSync(OUT, { recursive: true });
const report = { url: URL, replays: [], live: [], checks: {}, frame: {} };
const ok = (name, cond, detail) => {
  report.checks[name] = { pass: !!cond, detail };
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` (${JSON.stringify(detail)})` : ""}`);
};
const calls = (page) => page.$eval(".calls-n", (e) => Number(e.textContent));

async function pickSample(page, id) {
  await page.click(".topbar >> text=Photos").catch(() => page.click(".tb-btn:has(svg) >> nth=0"));
  await page.click(`.photo-pick img[src*="/${id}.jpg"]`);
  await page.waitForTimeout(900);
}

async function settle(page) {
  await page.waitForSelector(".rack-foot", { timeout: 90000 });
  await page.waitForFunction(() => !document.querySelector(".lamp[data-on]"), null, { timeout: 90000 });
  await page.waitForTimeout(900);
}

(async () => {
  const browser = await chromium.launch({ headless: true, args: ["--mute-audio", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });

  // ---- every replay, two widths, three moments
  for (const [w, h] of [
    [1440, 900],
    [390, 844],
  ]) {
    for (const look of LOOKS) {
      const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: w < 500 ? 2 : 1 });
      const tag = `${look.id}-${w}`;
      if (look === LOOKS[0]) {
        await page.goto(URL, { waitUntil: "networkidle" });
        await page.waitForTimeout(800);
        await page.screenshot({ path: path.join(OUT, `start-${w}.jpg`), type: "jpeg", quality: 82 });
      }
      await page.goto(`${URL}/?replay=${look.id}`, { waitUntil: "networkidle" });
      const t0 = Date.now();
      const total = look.chunks[look.chunks.length - 1][0];
      await page.waitForTimeout(Math.max(300, total * 0.55));
      await page.screenshot({ path: path.join(OUT, `${tag}-mid.jpg`), type: "jpeg", quality: 82 });
      await settle(page);
      await page.screenshot({ path: path.join(OUT, `${tag}-done.jpg`), type: "jpeg", quality: 82 });
      const parts = await page.$$eval(".rack .ctl", (els) => [...new Set(els.map((e) => e.className.split(" ")[0]))]);
      const title = await page.textContent(".rack-title");
      report.replays.push({ id: look.id, width: w, title, ms: Date.now() - t0, parts, modelCalls: await calls(page) });
      await page.close();
    }
  }
  ok("replays never count as model calls", report.replays.every((r) => r.modelCalls === 0));
  const desk = report.replays.filter((r) => r.width === 1440).map((r) => r.parts.sort().join(","));
  ok("different looks give different racks", new Set(desk).size >= Math.min(4, desk.length), { distinctPartSets: new Set(desk).size, of: desk.length });

  // ---- one full session at 1440
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const film = LOOKS.find((l) => l.id === "street-90s") || LOOKS[0];
  await page.goto(`${URL}/?replay=${film.id}`, { waitUntil: "networkidle" });
  await settle(page);
  const before = await calls(page);

  // drag a knob: frame intervals (rAF) and render cost (CPU side of the WebGL draw)
  const knob = page.locator(".knob-dial").first();
  await knob.scrollIntoViewIfNeeded();
  const label = await page.locator(".knob .ctl-label").first().textContent();
  const valueBefore = await knob.getAttribute("aria-valuenow");
  const box = await knob.boundingBox();
  await page.evaluate(() => {
    window.__ft = [];
    window.__darkroom.frameTimes.length = 0;
    let last = performance.now();
    const loop = (t) => {
      window.__ft.push(t - last);
      last = t;
      if (window.__ft.length < 2000 && !window.__stopFt) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 0; i < 60; i++) {
    await page.mouse.move(box.x + box.width / 2 + i * 1.5, box.y + box.height / 2 - i * 1.2);
    await page.waitForTimeout(16);
  }
  const ft = await page.evaluate(() => {
    window.__stopFt = true;
    const f = window.__ft.slice(2);
    const r = window.__darkroom.frameTimes.slice();
    const pct = (a, q) => a.slice().sort((x, y) => x - y)[Math.floor(a.length * q)] ?? 0;
    return { frames: f.length, rafMedian: pct(f, 0.5), rafP95: pct(f, 0.95), renders: r.length, renderMedian: pct(r, 0.5), renderP95: pct(r, 0.95) };
  });
  await page.mouse.up();
  await page.screenshot({ path: path.join(OUT, "drag-1440.jpg"), type: "jpeg", quality: 82 });
  report.frame = { ...ft, note: "headless Chromium with SwiftShader (CPU WebGL); a real GPU is much faster" };
  const valueAfter = await knob.getAttribute("aria-valuenow");
  ok("dragging a knob changes its value", valueAfter !== valueBefore, { label, valueBefore, valueAfter });
  ok("dragging a knob makes 0 model calls", (await calls(page)) === before);
  console.log("frame", JSON.stringify(ft));

  // keyboard on a knob
  await knob.focus();
  const k0 = await knob.getAttribute("aria-valuenow");
  await page.keyboard.press("ArrowDown");
  ok("knobs work from the keyboard", (await knob.getAttribute("aria-valuenow")) !== k0);

  // follow-up (replayed): only some controls change, they get the spotlight
  const follow = film.follow && film.follow[0];
  if (follow) {
    const knobsBefore = await page.$$eval(".knob-dial, .fader input", (els) => els.map((e) => e.getAttribute("aria-valuenow") ?? e.value));
    // the replay-only demo has no prompt: its recorded follow-ups are buttons
    if (await page.$(".ask input")) {
      await page.fill(".ask input", follow.prompt);
      await page.press(".ask input", "Enter");
    } else await page.click(`.ask-follow button:has-text("${follow.prompt}")`);
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUT, "followup-spotlight-1440.jpg"), type: "jpeg", quality: 82 });
    await settle(page);
    const knobsAfter = await page.$$eval(".knob-dial, .fader input", (els) => els.map((e) => e.getAttribute("aria-valuenow") ?? e.value));
    const changed = knobsAfter.filter((v, i) => v !== knobsBefore[i]).length;
    ok("a recorded follow-up makes 0 model calls", (await calls(page)) === before);
    ok("follow-up changes only a few controls", changed > 0 && changed <= 3, { changed, of: knobsAfter.length });
    // undo goes back
    await page.locator("body").click({ position: { x: 5, y: 300 } });
    await page.keyboard.press("z");
    await page.waitForTimeout(500);
    const knobsUndo = await page.$$eval(".knob-dial, .fader input", (els) => els.map((e) => e.getAttribute("aria-valuenow") ?? e.value));
    ok("undo restores the values before the follow-up", JSON.stringify(knobsUndo) === JSON.stringify(knobsBefore), { knobsUndo, knobsBefore });
    await page.keyboard.press("Shift+Z");
    await page.waitForTimeout(500);
    const knobsRedo = await page.$$eval(".knob-dial, .fader input", (els) => els.map((e) => e.getAttribute("aria-valuenow") ?? e.value));
    ok("redo brings the follow-up back", JSON.stringify(knobsRedo) === JSON.stringify(knobsAfter), { knobsRedo, knobsAfter });
  }

  // before/after: hold backslash
  await page.keyboard.down("\\");
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(OUT, "before-hold-1440.jpg"), type: "jpeg", quality: 82 });
  await page.keyboard.up("\\");

  // program view
  await page.click("text=Program");
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, "program-1440.jpg"), type: "jpeg", quality: 82 });
  ok("program view shows $state bindings", (await page.locator(".program code[data-state]").count()) > 2);
  await page.click("text=Controls");

  // save look, apply to another photo, batch
  const callsBeforeLooks = await calls(page);
  await page.click(".rack-foot >> text=Save look");
  await page.waitForSelector(".look-card");
  await pickSample(page, "travel");
  await page.click(".look-apply");
  await page.waitForTimeout(1800);
  await page.screenshot({ path: path.join(OUT, "preset-applied-1440.jpg"), type: "jpeg", quality: 82 });
  ok("applying a saved look makes 0 model calls", (await calls(page)) === callsBeforeLooks);
  await page.click(".look-card >> text=Batch…");
  await page.waitForFunction(() => document.querySelectorAll(".batch-img").length >= 4, null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(OUT, "batch-1440.jpg"), type: "jpeg", quality: 82 });
  const [zipDl] = await Promise.all([page.waitForEvent("download", { timeout: 120000 }), page.click(".batch >> text=/Download \\d+ full-size/")]);
  const zipPath = path.join(OUT, "..", "..", "local", "batch.zip");
  fs.mkdirSync(path.dirname(zipPath), { recursive: true });
  await zipDl.saveAs(zipPath);
  ok("batch zip downloads", fs.statSync(zipPath).size > 100000, { bytes: fs.statSync(zipPath).size });
  ok("batch makes 0 model calls", (await calls(page)) === callsBeforeLooks);
  await page.keyboard.press("Escape");
  await page.click(".modal-bg", { position: { x: 5, y: 5 } }).catch(() => {});
  await page.waitForTimeout(300);

  // export full size (E), with the "developing" reveal
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.keyboard.press("e")]);
  await page.waitForTimeout(150);
  const file = path.join(OUT, "..", "..", "local", (await dl.suggestedFilename()) || "export.jpg");
  await dl.saveAs(file);
  const dims = await page.evaluate(async (b64) => {
    const img = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${b64}`)).blob());
    return [img.width, img.height];
  }, fs.readFileSync(file).toString("base64"));
  ok("export is full resolution", dims[0] === 2000 || dims[1] === 2000, { dims, file: path.basename(file) });
  // share link: copy it, open it in a fresh tab: the same look on that tab's photo, 0 model calls
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: URL });
  let link = "";
  page.once("dialog", async (d) => {
    link = d.defaultValue();
    await d.dismiss();
  });
  await page.click(".rack-foot >> text=Copy link");
  await page.waitForTimeout(500);
  if (!link) link = await page.evaluate(() => navigator.clipboard.readText()).catch(() => "");
  const sharedTitle = await page.textContent(".rack-title");
  const tab = await ctx.newPage();
  await tab.goto(link, { waitUntil: "networkidle" });
  await tab.waitForSelector(".rack-title", { timeout: 30000 });
  await tab.waitForTimeout(1500);
  await tab.screenshot({ path: path.join(OUT, "shared-link-1440.jpg"), type: "jpeg", quality: 82 });
  ok("a share link opens the same look with 0 model calls", (await tab.textContent(".rack-title")) === sharedTitle && (await calls(tab)) === 0, { chars: link.length, title: sharedTitle });
  ok("the share link carries no photo", !/samples|data:image|blob:/.test(decodeURIComponent(link)) && link.length < 4000);
  await tab.close();

  // drags outside the controls: a histogram zone turns its knob; the focus point on the photo moves the blur
  const t2 = await ctx.newPage();
  t2.on("pageerror", (e) => errors.push(e.message));
  await t2.goto(`${URL}/?replay=indoor-fix`, { waitUntil: "networkidle" });
  await t2.waitForSelector(".rack-foot", { timeout: 60000 });
  await t2.waitForTimeout(1500);
  const shadowsKnob = t2.locator(".knob", { hasText: "Shadows" }).locator(".knob-dial");
  const sBefore = Number(await shadowsKnob.getAttribute("aria-valuenow"));
  const hb = await t2.locator(".tscope canvas").boundingBox();
  await t2.mouse.move(hb.x + hb.width * 0.15, hb.y + hb.height / 2);
  await t2.mouse.down();
  await t2.mouse.move(hb.x + hb.width * 0.15 + 70, hb.y + hb.height / 2, { steps: 8 });
  await t2.mouse.up();
  await t2.waitForTimeout(600);
  const sAfter = Number(await shadowsKnob.getAttribute("aria-valuenow"));
  await t2.screenshot({ path: path.join(OUT, "scope-drag-1440.jpg"), type: "jpeg", quality: 82 });
  ok("dragging the histogram's shadows zone turns the Shadows knob", sAfter > sBefore, { sBefore, sAfter });
  ok("the scopes are there: histogram and vectorscope", (await t2.locator(".tscope").count()) === 1 && (await t2.locator(".vscope").count()) === 1);
  await t2.goto(`${URL}/?replay=statue-face`, { waitUntil: "networkidle" });
  await t2.waitForSelector(".rack-foot", { timeout: 60000 });
  await t2.waitForTimeout(1500);
  const blurX = () => t2.evaluate(() => window.__darkroom.ops().find((o) => o.op === "blur")?.params.x);
  const fx0 = await blurX();
  const pb = await t2.locator(".focus-puck").boundingBox();
  const cb = await t2.locator("canvas.photo").boundingBox();
  await t2.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
  await t2.mouse.down();
  await t2.mouse.move(cb.x + cb.width * 0.3, cb.y + cb.height * 0.4, { steps: 10 });
  await t2.mouse.up();
  await t2.waitForTimeout(800);
  const fx1 = await blurX();
  await t2.screenshot({ path: path.join(OUT, "focus-drag-1440.jpg"), type: "jpeg", quality: 82 });
  ok("dragging the focus point on the photo moves the blur centre", Math.abs(fx1 - 0.3) < 0.03 && fx1 !== fx0, { fx0, fx1 });
  ok("a detail section shows a 100% loupe", (await t2.locator(".loupe canvas").count()) === 1);
  ok("on-photo and scope drags make 0 model calls", (await calls(t2)) === 0);
  await t2.close();

  ok("no page errors", errors.length === 0, errors.slice(0, 3));
  await ctx.close();

  // ---- live model looks
  if (LIVE) {
    const asks = [
      ["indoor", "fix this dark, orange indoor shot"],
      ["landscape", "cinematic and moody, teal shadows"],
      ["night", "make it a black-and-white street photo, gritty"],
      ["portrait", "bring out the face, soften the background"],
    ];
    for (const [sample, prompt] of asks) {
      const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await p.goto(URL, { waitUntil: "networkidle" });
      await p.waitForTimeout(800);
      await pickSample(p, sample);
      await p.fill(".ask input", prompt);
      const t0 = Date.now();
      await p.keyboard.press("Enter");
      await p.waitForSelector(".rack-title", { timeout: 60000 });
      await p.waitForTimeout(700);
      await p.screenshot({ path: path.join(OUT, `live-${sample}-mid.jpg`), type: "jpeg", quality: 82 });
      await settle(p);
      await p.screenshot({ path: path.join(OUT, `live-${sample}-done.jpg`), type: "jpeg", quality: 82 });
      const parts = await p.$$eval(".rack .ctl", (els) => [...new Set(els.map((e) => e.className.split(" ")[0]))]);
      report.live.push({ sample, prompt, title: await p.textContent(".rack-title"), ms: Date.now() - t0, source: await p.textContent(".rack-source"), parts, modelCalls: await calls(p) });
      await p.close();
    }
    ok("live looks each made exactly the model calls shown", report.live.every((l) => l.modelCalls >= 1 && l.modelCalls <= 2), report.live.map((l) => l.modelCalls));
  }

  await browser.close();
  if (!LIVE) {
    // keep the live results of the last --live run
    try {
      report.live = JSON.parse(fs.readFileSync(path.join(OUT, "e2e.json"), "utf8")).live || [];
    } catch {}
  }
  fs.writeFileSync(path.join(OUT, "e2e.json"), JSON.stringify(report, null, 2));
  const failed = Object.entries(report.checks).filter(([, v]) => !v.pass);
  console.log(failed.length ? `FAILED: ${failed.map(([k]) => k).join(", ")}` : "all checks passed");
  process.exit(failed.length ? 1 : 0);
})();
