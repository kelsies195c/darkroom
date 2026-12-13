// Serves the browser models from a local folder in the Hugging Face URL layout, so tests and recordings never touch
// the network. Usage: node scripts/serve-models.mjs [dir=~/.cache/darkroom-models/web] [port=7870], then start the app
// with NEXT_PUBLIC_DARKROOM_MODEL_BASE=http://127.0.0.1:7870
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";

const dir = process.argv[2] || join(homedir(), ".cache/darkroom-models/web");
const port = Number(process.argv[3] || 7870);
const MAP = {
  "/Xenova/clipseg-rd64-refined/resolve/main/onnx/model_quantized.onnx": "clipseg/onnx/model_quantized.onnx",
  "/Xenova/clipseg-rd64-refined/resolve/main/tokenizer.json": "clipseg/tokenizer.json",
  "/andraniksargsyan/migan/resolve/main/migan_pipeline_v2.onnx": "migan/migan_pipeline_v2.onnx",
  "/Xenova/slimsam-77-uniform/resolve/main/onnx/vision_encoder_quantized.onnx": "slimsam/onnx/vision_encoder_quantized.onnx",
  "/Xenova/slimsam-77-uniform/resolve/main/onnx/prompt_encoder_mask_decoder_quantized.onnx": "slimsam/onnx/prompt_encoder_mask_decoder_quantized.onnx",
};
createServer((req, res) => {
  const f = MAP[new URL(req.url, "http://x").pathname];
  const file = f && join(dir, f);
  res.setHeader("Access-Control-Allow-Origin", "*");
  if (!file || !existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": statSync(file).size });
  createReadStream(file).pipe(res);
}).listen(port, "127.0.0.1", () => console.log(`models on http://127.0.0.1:${port}`));
