// Records the replayed looks: drives the real app (real image context from each sample) against the live model,
// while the server appends every model reply with its chunk timings to $DARKROOM_RECORD_DIR/calls.jsonl.
// Then: npx tsx scripts/build-replays.ts. Needs DARKROOM_PLAYWRIGHT and a dev server started with DARKROOM_RECORD_DIR.
const { chromium } = require(process.env.DARKROOM_PLAYWRIGHT);
const LOOKS = require("./replays.json");
const url = process.env.DARKROOM_URL || "http://localhost:3210";

(async () => {
  const browser = await chromium.launch({ headless: true, args: ["--mute-audio", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  // ONLY=id,id records just those looks
  const only = process.env.ONLY ? process.env.ONLY.split(",") : null;
  for (const look of LOOKS.filter((l) => !only || only.includes(l.id))) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(url, { waitUntil: "networkidle" });
    await page.click("text=Photos");
    await page.click(`.photo-pick img[src*="/${look.sample}.jpg"]`);
    await page.waitForTimeout(1500);
    for (const prompt of [look.prompt, ...(look.follow || [])]) {
      await page.fill(".ask input", prompt);
      await page.keyboard.press("Enter");
      await page.waitForSelector(".rack-foot", { timeout: 90000 });
      await page.waitForFunction(() => !document.querySelector(".lamp[data-on]"), null, { timeout: 90000 });
      await page.waitForTimeout(1200);
      console.log(look.id, "|", prompt, "|", await page.textContent(".rack-title"));
    }
    await page.close();
  }
  await browser.close();
})();
