// Runs the real engine in headless Chromium (SwiftShader WebGL2) for the shader tests. The Playwright module path
// comes from DARKROOM_PLAYWRIGHT; without it the GPU tests are skipped.

import { build } from "esbuild";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

export const PLAYWRIGHT = process.env.DARKROOM_PLAYWRIGHT;

type Browser = { newPage(): Promise<Page>; close(): Promise<void> };
export type Page = {
  setContent(html: string): Promise<void>;
  addScriptTag(o: { content: string }): Promise<unknown>;
  evaluate<T, A>(fn: (a: A) => T | Promise<T>, arg: A): Promise<T>;
};

export async function openEngine(): Promise<{ page: Page; close: () => Promise<void> }> {
  const req = createRequire(import.meta.url);
  const { chromium } = req(PLAYWRIGHT!) as { chromium: { launch(o: object): Promise<Browser> } };
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL("./gpu-entry.ts", import.meta.url))],
    bundle: true,
    format: "iife",
    write: false,
    logLevel: "silent",
  });
  const browser = await chromium.launch({ headless: true, args: ["--mute-audio", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage();
  await page.setContent("<canvas id=c></canvas>");
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  return { page, close: () => browser.close() };
}
