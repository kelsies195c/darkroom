// Copies onnxruntime-web's WebAssembly runtime into public/ort (not committed) so the browser loads it from this
// site, not a CDN. Runs before dev and build.
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
const from = "node_modules/onnxruntime-web/dist";
const to = "public/ort";
if (!existsSync(from)) process.exit(0);
mkdirSync(to, { recursive: true });
for (const f of readdirSync(from)) if (/^ort-wasm-simd-threaded(\.jsep|\.asyncify)?\.(mjs|wasm)$/.test(f)) copyFileSync(`${from}/${f}`, `${to}/${f}`);
