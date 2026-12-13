// Screenshot helper: node scripts/shot.cjs <url> <out.png> [width] [height] [actions-json]
// Playwright comes from DARKROOM_PLAYWRIGHT (a path), headless and muted, one browser at a time.
const { chromium } = require(process.env.DARKROOM_PLAYWRIGHT);
(async () => {
  const [url, out, w = "1440", h = "900", steps = "[]"] = process.argv.slice(2);
  const browser = await chromium.launch({ headless: true, args: ["--mute-audio", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: +(process.env.DPR || 1) });
  page.on("console", (m) => m.type() === "error" && console.log("console:", m.text()));
  page.on("pageerror", (e) => console.log("pageerror:", e.message));
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  for (const s of JSON.parse(steps)) {
    if (s.click) await page.click(s.click);
    if (s.fill) await page.fill(s.fill[0], s.fill[1]);
    if (s.press) await page.keyboard.press(s.press);
    if (s.wait) await page.waitForTimeout(s.wait);
    if (s.shot) await page.screenshot({ path: s.shot });
  }
  await page.screenshot({ path: out });
  await browser.close();
})();
