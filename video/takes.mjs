// The takes of the Darkroom film. Usage: node takes.mjs <hook|film|teal|phone>
//   hook   indoor photo, typed "fix this dark, orange indoor shot", live model                     -> 1 model request
//   film   the recorded 90s film look on the street photo (replay, real timing), drag Grain, the Program,
//          typed follow-up "less grain, warmer" (live), Save look, Batch on 4 photos            -> 1 model request
//   teal   landscape, "cinematic and moody, teal shadows" (live), before/after wipe, export (E)    -> 1 model request
//   phone  390 px: a recorded look (replay), the bottom sheet, a knob turned                       -> 0 model requests
// A repair round, when the guard asks for one, is one more request and is logged like any other.
import { BASE, setup } from "./rec.mjs";

const take = process.argv[2];
const opts = take === "phone" ? { w: 390, h: 844, dpr: 2 } : { w: 1440, h: 900, dpr: 2 };
const t = await setup(take, opts);
const { page, cur, mark, start, stop, done, rects } = t;
const pause = (ms) => page.waitForTimeout(ms);
const ask = page.locator(".ask input");

async function openPhoto(id) {
  await cur.click(page.locator(".tb-btn", { hasText: "Photos" }), "photos");
  await pause(500);
  await cur.click(page.locator(`.photo-pick img[src*="/${id}.jpg"]`), id);
  await pause(1200);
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

const REPLAY = { phone: "udon-bright", film: "street-90s" }[take];
if (REPLAY) {
  // record from the first frame: the replay starts as soon as the photo is in
  await page.goto(`${BASE}/?replay=${REPLAY}`, { waitUntil: "commit" });
  await start();
  await page.waitForSelector("canvas.photo", { timeout: 60_000 });
} else {
  await page.goto(BASE, { waitUntil: "load" });
  await page.waitForSelector("canvas.photo", { timeout: 60_000 });
  await pause(1500);
}

if (take === "hook") {
  await rects("stage", ".stage");
  await start();
  await pause(900);
  await type("fix this dark, orange indoor shot", "indoor");
  await rects("rack", ".rack-col");
  await pause(3200);
} else if (take === "film") {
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
} else if (take === "teal") {
  await openPhoto("landscape");
  await start();
  await pause(600);
  await type("cinematic and moody, teal shadows", "teal");
  await rects("rack", ".rack-col");
  await rects("stage", ".stage");
  await pause(1800);
  const photo = page.locator("canvas.photo");
  const b = await photo.boundingBox();
  const y = b.y + b.height * 0.55;
  await cur.to(photo, 500, "photo");
  await page.mouse.move(b.x + b.width * 0.12, y);
  await page.evaluate(([a, c]) => window.__curMove(a, c, 300), [b.x + b.width * 0.12, y]);
  await pause(350);
  await page.mouse.down();
  mark("wipe");
  for (const [to, ms] of [[0.78, 1500], [0.4, 1100], [0.62, 800]]) {
    const from = (await page.evaluate(() => window.__wipeX ?? null)) ?? null;
    const steps = Math.round(ms / 16);
    const x0 = from ?? b.x + b.width * 0.12;
    for (let i = 1; i <= steps; i++) {
      const p = 0.5 - 0.5 * Math.cos((Math.PI * i) / steps);
      const x = x0 + (b.x + b.width * to - x0) * p;
      await page.mouse.move(x, y);
      await page.evaluate(([a, c]) => { window.__curMove(a, c, 16); window.__wipeX = a; }, [x, y]);
      await pause(16);
    }
    await pause(250);
  }
  await page.mouse.up();
  mark("wipe-end");
  await pause(900);
  await cur.hide();
  await page.mouse.move(opts.w - 3, opts.h / 2);
  mark("export");
  await page.keyboard.press("e");
  await page.waitForEvent("download", { timeout: 60_000 }).catch(() => {});
  mark("exported");
  await pause(2500);
} else if (take === "phone") {
  await done();
  mark("replayed");
  await pause(1500);
  await rects("sheet", ".rack-col");
  await cur.click(page.locator(".sheet-grip"), "grip");
  mark("full");
  await pause(1600);
  const k = page.locator(".knob-dial").first();
  await turn(k, 30, -60, 1200);
  await pause(1500);
}

await stop();
