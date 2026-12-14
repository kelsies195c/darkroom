# Content edits: removal, word masks and generative fill

Darkroom can change what is *in* a photo, not only how it looks. You ask in words ("remove the tourists", "replace the
sky with a sunset", "put the dog on a snowy field"). The same text model that writes the look rack decides between a
removal, a fill and a look. It writes `gen` ops into the recipe, and the rack gets the parts to steer them.

| Edit | Where it runs | Model | Licence |
|---|---|---|---|
| Word masks ("sky", "person", "chairs") | in the browser | CLIPSeg rd64-refined, quantized ONNX (139 MB) | Apache-2.0 |
| Exact edges for fills | in the browser | SlimSAM-77, quantized ONNX (14 MB) | Apache-2.0 |
| Removal | in the browser, or on your own GPU when one is connected | MI-GAN pipeline v2, ONNX (28 MB); or FLUX.2 [klein] 4B | MIT; Apache-2.0 |
| Generative fill | on your own GPU | FLUX.2 [klein] 4B, Q4_K_M GGUF, through stable-diffusion.cpp | Apache-2.0 |

Nothing goes to a hosted image model. Masks never leave the browser, and neither does a removal without a GPU. A fill,
or a removal with a GPU connected, sends a crop around the area to the local endpoint on your machine and gets an image
back.

## How it fits the rack

- **Recipe op.** `{op: "gen", kind: "remove" | "fill", mask, prompt, seed, strength}` sits first in the recipe.
  - It changes the *source* the look renders on, not the per-pixel shader.
  - The look ops after it work on the edited photo.
- **Context.** When the word-mask model is already in the browser, the text model also gets a segment line:
  `Segments found on the device: sky 31%, person ×3`.
- **Rack parts.** The parts for content edits are generic, like the others:
  - `MaskPicker`: one chip per area found, plus a brush.
  - `GenLayer`: result, prompt, Reroll.
  - `Strength`: how much of the edit shows.
  - `Variations`: up to 4 versions; pick one.
  - `ReplayNote`: where each edit ran, or how to run fills locally.
- **Follow-ups edit in place.** "make the sunset more purple" only re-declares `$skyPrompt`. That one layer reruns; the
  look rack stays put.
- **Masks.** A mask can be:
  - a word;
  - everything but a word (`"not dog"`);
  - a surface and the space above it (`"on table"`, for putting something on it);
  - `"all"`;
  - or a painted selection.
- **Cache.** Results are cached in IndexedDB under a hash of the photo, the edit, the mask, the prompt, the seed and the
  model. Undo, redo and reload never redo the work.
- **Saved looks and share links never carry a content edit.** They belong to one photo, so `stripGen` removes the ops,
  their parts and their `$states`.
- **Export stays at full resolution.**
  - Layers are kept in normalised photo coordinates (rect + patch + mask).
  - The same layer composites onto the 2048 px preview and onto the full-size original before the look renders.

### Removal

- **Finding the area.** CLIPSeg looks at the whole frame plus 12 overlapping tiles, so distant people are found too.
- **Removing without a GPU.** Each area found is removed on its own small crop (≤ 512 px) by MI-GAN, one after the
  other. It runs in multi-threaded WebAssembly (the page is cross-origin isolated). Measured removals took 2.6–6.1 s
  in a headless Chromium.
- **Removing on a local GPU.** When an endpoint is connected, FLUX.2 klein repaints the areas instead.
  - Nearby or dense areas share one crop of up to 768 px, and the result comes back at up to 1024 px.
  - It is told to show "only the empty background that continues around them", and it rebuilds what the people
    hid: pavement, a shop front, a cabinet.
  - It is much better than MI-GAN on groups and crowds.
  - If the endpoint stops answering, the removal falls back to MI-GAN.
- **Blending.** The result is blended back only inside the grown, feathered mask.

### Fill

- **The area.** CLIPSeg finds it.
  - SlimSAM then traces each area's exact outline from three points inside it, about 3 s once per photo.
  - Parts of SAM's outline that CLIPSeg doesn't back are dropped (a pale quarry on a hill traced as "sky").
  - Without SAM, a guided filter snaps CLIPSeg's mask to the photo's edges.
  - `"on table"` adds the space above the table, so a vase has room to stand up.
- **What is sent.** The crop around the mask (≤ 768 px, padded for context) is sent with an instruction built from the
  model's prompt: "Edit this photo: where the sky is, show …".
- **Size and speed.** The result comes back at up to 1.5× the crop (≤ 1024 px). That takes about 10–15 s on an 8 GB
  RTX 4060 (4 steps, cfg 1), with 7.0 GB of VRAM at the peak.
- **Blending.** The model's pixels go in as they are, only inside the feathered mask.
  - There is no colour correction at the seam.
  - One used to pull the new pixels toward the old ones along the edge, and it drew the old sky or grass back in as a
    halo.

## Run the generative fill locally

You need an NVIDIA GPU with 8 GB of VRAM, the CUDA toolkit, cmake, and about 7.5 GB of disk.

```bash
M=~/.cache/darkroom-models && mkdir -p $M/weights && cd $M
git clone --recursive https://github.com/leejet/stable-diffusion.cpp sd.cpp
cmake -S sd.cpp -B sd.cpp/build -DSD_CUDA=ON -DCMAKE_CUDA_ARCHITECTURES=89 -DSD_CUDA_CUTLASS_PATH:PATH=
cmake --build sd.cpp/build --config Release -j2 --target sd-server
cd weights
curl -LO https://huggingface.co/unsloth/FLUX.2-klein-4B-GGUF/resolve/main/flux-2-klein-4b-Q4_K_M.gguf
curl -LO https://huggingface.co/unsloth/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q4_K_M.gguf
curl -L -o flux2-vae.safetensors https://huggingface.co/black-forest-labs/FLUX.2-klein-4B/resolve/main/vae/diffusion_pytorch_model.safetensors
```

Build notes:

- `89` is the RTX 40 series; use your card's compute capability.
- Turning CUTLASS off keeps the build under 5 GB of RAM.
- Some CUDA versions need `-DCMAKE_CUDA_HOST_COMPILER=g++-12`.

Then:

```bash
scripts/gen-local.sh                       # FLUX.2 klein on 127.0.0.1:7861, 5 GB RAM cap, nice 19
DARKROOM_GEN_URL=http://127.0.0.1:7861 npm run dev
```

The server loads the weights on the first edit (about 12 s), then each edit takes about 3 s at 512 px and 11 s at
1024 px. It holds about 5 GB of VRAM. Set `DARKROOM_GPU_LOCK=/path/to/lock` if other jobs share the GPU: the server
holds that lock while it runs.

## The hosted demo

The hosted demo has a text model but no GPU, so it runs as the last case below, with `DARKROOM_LIMIT_PER_IP_HOUR=10`
and `DARKROOM_LIMIT_PER_HOUR=120`. Without the model variables it is replay-only (`replayOnly` in
`src/gen/manager.ts`: GET `/api/gen` says neither a GPU nor a live model is there):

- **Nothing runs a model in the browser either.** No word-mask scan, no SAM, no MI-GAN: their files are never fetched.
- **Fills and removals replay results recorded on a local GPU** with the same model, with the areas found then.
  - They are labelled "Recorded on a local GPU with FLUX.2 klein. Run it locally to edit your own photos."
  - Each fill has 4 recorded versions.
  - The recordings are in `public/recorded/`; `scripts/record-fills.cjs` makes them.
- **The prompt is a note** that the demo replays recorded edits; a look's recorded follow-ups are buttons there. Paint,
  Reroll and picking areas need a live model and are hidden or fixed. Knobs, undo, the wipe, saved looks and batch work.
- **With a text model but no GPU** (a local run without `DARKROOM_GEN_URL`), removal and word masks run in the
  browser, and a typed fill gets a rack, not an error. With no `DARKROOM_GEN_URL` the system prompt adds one rule
  (`NO_FILL_RULE` in `src/rack/prompt.ts`, repeated next to the request): no fill ops; build the look part of the
  request, with a rack note saying that generative fill needs a local GPU and that the samples' Content edits show
  recorded fills. Darkroom never shows a
  fill it didn't make. With a GPU connected the prompt is unchanged.

## Commands

| What | Command |
|---|---|
| Unit tests (no network) | `npm test` |
| Browser models from a local folder (tests, recordings) | `node scripts/serve-models.mjs` + `NEXT_PUBLIC_DARKROOM_MODEL_BASE=http://127.0.0.1:7870` |
| Content-edit e2e (either mode) | `PLAYWRIGHT_MODULE=… DARKROOM_URL=… node scripts/e2e-gen.cjs` |
| Record the text model for the gen looks | `ONLY=lake-sunset,… node scripts/record-replays.cjs` then `npx tsx scripts/build-replays.ts` |
| Record the sample fills | `PLAYWRIGHT_MODULE=… DARKROOM_URL=… node scripts/record-fills.cjs` (server with `DARKROOM_GEN_URL`) |

## Known limits

- CLIPSeg finds few of the small, distant pedestrians in the middle of the street sample. Lower thresholds and finer
  tiles didn't help. The brush is there for those.
- Without a GPU, removing a large area (a whole crowd) leaves a smooth patch where the people were. MI-GAN is a fast
  inpainter, not a generator.
- SAM's encoder peaks at about 1.5 GB of the page's memory, once per photo.
- On a local GPU, the larger results cost time: about 10–15 s per fill, and more for a removal of several areas.
