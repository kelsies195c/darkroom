// The takes of the Darkroom film v2 (the generative branch). Usage: node takes-v2.mjs <take>
//   v2-hook    indoor photo, typed "fix this dark, orange indoor shot", live model                       -> 1 model request
//   v2-film    the recorded 90s film look on the street photo (replay), drag Grain, the Program, typed
//              follow-up "less grain, warmer" (live), Save look, Batch on 4 photos                     -> 1 model request
//   v2-remove  street photo, typed "remove the tourists" (live): found and repainted on the local GPU,
//              then the before/after wipe dragged across the photo                         -> 1 model request
//   v2-sky     landscape, typed "replace the sky with a sunset, then a warm film look" (live): the sky
//              is filled by FLUX.2 klein on the local GPU; then undo / redo through the drying line     -> 1 model request
// v1's takes (takes.mjs) are left as they are. The takes that type a first ask open with ?replay=none: no sample is
// opened at start, so the drying line's "Original" is the photo picked in the take.
import { BASE, setup } from "./rec.mjs";

const take = process.argv[2];
const t = await setup(take, { w: 1440, h: 900, dpr: 2 });
const { page, cur, mark, start, stop, done, rects, log } = t;
const pause = (ms) => page.waitForTimeout(ms);
const ask = page.locator(".ask input");

async function openPhoto(id) {
  await cur.click(page.locator(".tb-btn", { hasText: "Photos" }), "photos");
  await pause(500);
  await cur.click(page.locator(`.photo-pick img[src*="/${id}.jpg"]`), id);
  await pause(1400);
}

async function type(text, label) {
  await cur.click(ask, "ask");
  await pause(250);
  await cur.hide();
  mark(`typing-${label}`);
  await ask.pressSequentially(text, { delay: 55 });
  await pause(400);
  mark(`ask-${label}`);
  await ask.press("Enter");
  await page.waitForSelector(".rack-title", { timeout: 90_000 });
  mark(`first-${label}`);
  await done();
  mark(`done-${label}`);
}

/** Every content-edit layer finished (done, failed or waiting for an endpoint). */
async function settled(ms = 180_000) {
  await page.waitForFunction(() => {
    const s = window.__darkroomGen?.snapshot();
    return s && s.layers.length > 0 && s.layers.every((l) => !["waiting", "working"].includes(l.status));
  }, null, { timeout: ms });
  const l = await page.evaluate(() => window.__darkroomGen.snapshot().layers.map((x) => ({ spec: x.spec, status: x.status, source: x.source, ms: x.ms, rect: x.rect, chips: x.chips?.length })));
  log({ type: "layers", layers: l });
  console.log("layers", JSON.stringify(l));
}

/** Drag a knob by (dx, dy) CSS px over `ms`, with the drawn cursor following. */
async function turn(knob, dx, dy, ms = 1400) {
  await knob.scrollIntoViewIfNeeded();
  const b = await knob.boundingBox();
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await cur.to(knob, 500, "knob");
  await page.mouse.move(x, y);
  await page.mouse.down();
  mark("drag-start");
  const steps = Math.round(ms / 16);
  for (let i = 1; i <= steps; i++) {
    const p = 0.5 - 0.5 * Math.cos((Math.PI * i) / steps);
    await page.mouse.move(x + dx * p, y + dy * p);
    await page.evaluate(([a, b]) => window.__curMove(a, b, 16), [x + dx * p, y + dy * p]);
    await pause(16);
  }
  await page.mouse.up();
  mark("drag-end");
}

if (take === "v2-film") {
  // record from the first frame: the replay starts as soon as the photo is in
  await page.goto(`${BASE}/?replay=street-90s`, { waitUntil: "commit" });
  await start();
  await page.waitForSelector("canvas.photo", { timeout: 60_000 });
} else {
  await page.goto(take === "v2-hook" ? BASE : `${BASE}/?replay=none`, { waitUntil: "load" });
  if (take === "v2-hook") await page.waitForSelector("canvas.photo", { timeout: 60_000 });
  await pause(1500);
}

if (take === "v2-hook") {
  await rects("stage", ".stage");
  await start();
  await pause(900);
  await type("fix this dark, orange indoor shot", "indoor");
  await rects("rack", ".rack-col");
  await pause(3200);
} else if (take === "v2-film") {
  await done();
  mark("replayed");
  await rects("rack", ".rack-col");
  await rects("stage", ".stage");
  await pause(1500);
  const knobs = page.locator(".knob", { hasText: /grain/i }).locator(".knob-dial");
  const grain = (await knobs.count()) ? knobs.first() : page.locator(".knob-dial").first();
  await rects("grain", ".knob");
  await turn(grain, 40, -70);
  await pause(800);
  await turn(grain, -20, 30, 900);
  await pause(1200);
  await cur.click(page.getByRole("tab", { name: "Program" }).or(page.locator("button", { hasText: /^Program$/ })).first(), "program");
  mark("program");
  await pause(300);
  await rects("program", ".program");
  await cur.hide();
  await pause(4500);
  await cur.click(page.getByRole("tab", { name: "Controls" }).or(page.locator("button", { hasText: /^Controls$/ })).first(), "controls");
  await pause(700);
  await type("less grain, warmer", "follow");
  await rects("spot", ".ctl[data-spot]");
  await pause(3000);
  await cur.click(page.locator(".rack-foot").getByText("Save look"), "save");
  mark("saved");
  await page.waitForSelector(".look-card");
  await pause(1200);
  await cur.click(page.locator(".look-card").getByText("Batch…"), "batch");
  mark("batch");
  await page.waitForFunction(() => document.querySelectorAll(".batch-img").length >= 4, null, { timeout: 60_000 });
  mark("batch-ready");
  await rects("batch", ".batch");
  await pause(4200);
} else if (take === "v2-remove") {
  await openPhoto("street");
  await start();
  await pause(600);
  await type("remove the tourists", "remove");
  await settled();
  mark("removed");
  await rects("rack", ".rack-col");
  await rects("chips", ".mask-chip");
  await rects("where", ".where");
  await rects("stage", ".stage");
  await rects("photo", "canvas.photo");
  await pause(2200);
  // drag the before/after wipe across the photo: left of it the street as shot, with the tourists
  const photo = page.locator("canvas.photo");
  const b = await photo.boundingBox();
  const y = b.y + b.height * 0.5;
  await cur.to(photo, 500, "photo");
  await page.mouse.move(b.x + b.width * 0.04, y);
  await page.evaluate(([a, c]) => window.__curMove(a, c, 300), [b.x + b.width * 0.04, y]);
  await pause(350);
  await page.mouse.down();
  mark("wipe");
  let x0 = b.x + b.width * 0.04;
  // each step re-renders the full-size photo with its layer (about 0.1 s), so few steps keep the drag brisk
  for (const [to, steps] of [[0.97, 16], [0.3, 12]]) {
    const x1 = b.x + b.width * to;
    for (let i = 1; i <= steps; i++) {
      const x = x0 + (x1 - x0) * (0.5 - 0.5 * Math.cos((Math.PI * i) / steps));
      await page.mouse.move(x, y);
      await page.evaluate(([a, c]) => window.__curMove(a, c, 16), [x, y]);
      await pause(16);
    }
    x0 = x1;
    await pause(300);
  }
  await page.mouse.up();
  mark("wipe-end");
  await cur.hide();
  await pause(1400);
} else if (take === "v2-sky") {
  await openPhoto("landscape");
  await start();
  await pause(600);
  await type("replace the sky with a sunset, then a warm film look", "sky");
  await settled();
  mark("filled");
  await rects("rack", ".rack-col");
  await rects("gen", ".gen-card");
  await rects("stage", ".stage");
  await rects("photo", "canvas.photo");
  await pause(3500);
  await rects("frames", ".frame");
  await cur.click(page.locator(".frame").first(), "original");
  mark("original");
  await pause(2200);
  await cur.click(page.locator(".frame").last(), "edited");
  mark("edited");
  await settled(60_000);
  mark("back");
  await cur.hide();
  await pause(2600);
}

await stop();
