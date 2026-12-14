# Status

Darkroom, Burn The Chat buildathon (OpenUI), Application track. Everything below was run on the build machine on
13 Dec 2026. Not deployed yet (deploy config is ready, see the end).

## Phases

| Phase | State | What works |
|---|---|---|
| 1. Engine | done | WebGL2 pipeline, one generated shader per recipe shape, CPU twin of every op, image load (JPEG/PNG/WebP, EXIF orientation, drop, paste, picker), full-size tiled export (JPEG/PNG, no EXIF, optional edge-print strip). |
| 2. Ops, recipe, guard, stats | done | 21 ops (exposure, contrast, tone, WB, vibrance/saturation, HSL bands, tone curve, split toning, lift/gamma/gain wheels, fade, B&W mixer, generated 3D LUTs, clarity, sharpen, halation, bloom, radial/elliptical background blur, vignette, grain, light leak, crop/letterbox). Recipe guard with ranges. Image stats and the 5-line context for the model. |
| 3. Rack, prompt, model, replays | done | 16-component control library in react-lang, generated system prompt (committed, test-checked), streaming route with per-IP and global rate limits, guard + deterministic self-heal + one repair round + safe fallback rack, 8 recorded looks with follow-ups replayed at real timing. |
| 4. Binding, follow-ups, history, looks | done | Every control bound to the recipe through $state; follow-ups merge only changed statements (spotlight + needle glide); undo/redo with a film-strip history; save look, apply, batch (zip), export/import looks. |
| 5. Design, motion, mobile, a11y | done | Darkroom identity (warm photo-paper surfaces, safelight red, Bricolage Grotesque + IBM Plex, Roll the film-canister mascot reacting to the studio's state), dark machined knobs and scopes, staggered entrance, knob sweeps, before/after wipe, developing reveal, reduced motion respected; bottom sheet at 390 px, looks drawer below 1180 px; keyboard (`\`, Z, Shift+Z, E, /, knob keys), ARIA on every control; text contrast AA. |
| 6. End to end, polish | done | `scripts/e2e.cjs`: 22 checks pass, four polish passes (see `docs/REVIEW.md`). |
| 7. Demo film | done | `video/out/darkroom-demo.mp4`, 61.9 s, two review passes plus a fix render. |
| 7b. Scopes, drags, links | done | Section scopes (loupe, vectorscope, draggable histogram), the blur focus as a puck on the photo, share links. |
| 8. Docs | done | `README.md`, this file, `NOTES.md` (decisions), `docs/REVIEW.md`, `CREDITS.md`. |

## Tests

- `npm test`: **62 passed** (vitest): 30 shader-vs-CPU cases in headless Chromium (every op, two seeds, the
  before/after split, the GPU blur levels), 7 guard, 4 self-heal, 4 prompt, 3 presets (round trip with 0 model
  calls, rejection, zip), 3 rate limiter, 2 image stats, 1 follow-up edit. No network in tests.
- `node scripts/e2e.cjs --live` against the production build: **22/22 checks pass**: replays count 0 model calls; 8
  looks give 4+ distinct sets of parts; knob drag changes the value with 0 model calls; knobs work from the keyboard;
  a recorded follow-up changes 2 of 6 controls with 0 calls; undo and redo of the follow-up; program view shows the
  $state bindings; save look and apply to another photo with 0 calls; batch zip (4 full-size photos) with 0 calls;
  export is full resolution (2000 px); a share link opens the same look in a fresh tab with 0 calls and carries no
  photo; dragging the histogram's shadows zone turns the Shadows knob; dragging the focus point moves the blur
  centre; the loupe, histogram and vectorscope appear; those drags make 0 calls; no page errors; 4 live looks made 1 model call each (no repair needed).

## Frame times (knob drag, 1440×900)

| Setup | rAF interval median | p95 |
|---|---|---|
| Headless Chromium, SwiftShader (CPU WebGL), DPR 1 | 16.7 ms | 16.8 ms |
| Headless Chromium, SwiftShader, DPR 2 | 16.7 ms | 16.7 ms |
| Headless Chromium, AMD Radeon 780M (ANGLE GL), DPR 2 | 16.7 ms | 16.7 ms |
| Headless Chromium, NVIDIA RTX 4060 (ANGLE Vulkan), DPR 2 | 16.7 ms | 16.8 ms |

CPU side of one preview draw: 0.6 ms median.

## Screenshots (`docs/shots/`)

- Replays, start / mid-stream / finished at 1440 and 390: `<look>-1440-mid.jpg`, `<look>-1440-done.jpg`,
  `<look>-390-mid.jpg`, `<look>-390-done.jpg` for indoor-fix, street-90s, lake-teal, statue-face, night-bw,
  udon-bright, harbour-polaroid, dog-dreamy; `start-1440.jpg`, `start-390.jpg`.
- Live model: `live-indoor-*`, `live-landscape-*`, `live-night-*`, `live-portrait-*` (mid and done).
- Interactions: `drag-1440.jpg`, `followup-spotlight-1440.jpg`, `before-hold-1440.jpg`, `program-1440.jpg`,
  `preset-applied-1440.jpg`, `batch-1440.jpg`. Results: `e2e.json`.

## Film

`video/out/darkroom-demo.mp4` (not in git, 30 MB): 61.9 s, 1920×1080, 30 fps, H.264 + AAC, -16.0 LUFS, peak
-1.4 dBFS. 11 beats: hook (live indoor fix, counter 0→1), sentence card, recorded 90s film with a Grain drag
("Turning a knob: 0 model calls"), the OpenUI Lang program, live follow-up "less grain, warmer" (two values
change), two racks side by side (film vs live teal), before/after drag, save look + batch of 4 (0 calls), 390 px
phone, export with the privacy line, end card. Beat list: `video/FILM.md`; stills: `video/out/stills/`.

The film and stills show the layout before the last UI pass (see `docs/REVIEW.md`, item 11); they need a re-record.

## Commands

```sh
npm install --no-audit --no-fund
npm run typecheck && npm test            # DARKROOM_PLAYWRIGHT=<playwright module path> enables the shader tests
npm run prompt                           # regenerate docs/system-prompt*.md after changing the library or ops
npm run build && npm start               # http://localhost:3210; set OPENUI_LLM_API_BASE/KEY/MODEL for live looks
DARKROOM_ENV=<env file> scripts/dev.sh [dev|start]
node scripts/e2e.cjs [--live]            # against a running server; screenshots into docs/shots/
DARKROOM_RECORD_DIR=<dir> scripts/dev.sh # then node scripts/record-replays.cjs && npx tsx scripts/build-replays.ts
```

Film: see the last line of `video/FILM.md`.

## Deploy (prepared, not done)

`amplify.yml` (AWS Amplify Hosting, Next.js SSR, caches only `.next/cache`). Environment variables to set in the
console: `OPENUI_LLM_API_BASE`, `OPENUI_LLM_API_KEY`, `OPENUI_LLM_MODEL`; optional `DARKROOM_LIMIT_PER_IP_HOUR`
(default 30) and `DARKROOM_LIMIT_PER_HOUR` (default 300). Without the model variables the site serves the 8
recorded looks.

## Generative (branch)

Branch `generative`, not merged. Content edits: removal, word masks and generative fill, written by the model as
`gen` ops with their own rack parts (`MaskPicker`, `GenLayer`, `Strength`, `Variations`, `ReplayNote`). Details and
setup: [`docs/GENERATIVE.md`](docs/GENERATIVE.md). Decisions: `NOTES.md`. Judge pass: `docs/REVIEW.md`.

**What works**

| Flow | Hosted demo | Local run with `DARKROOM_GEN_URL` |
|---|---|---|
| Removal ("remove the tourists", "remove the chairs") | live, in the browser (MI-GAN) | live on the local GPU (FLUX.2 klein), MI-GAN if the endpoint drops |
| Word masks (person, sky, chair, "not dog", "on table") | live, in the browser (CLIPSeg; SlimSAM traces fill edges) | live |
| Brush selection | live | live |
| Fill on the 6 sample photos (sky, storm, snow, wood, tulips, park) | replays recorded real fills, 4 versions each, labelled "Recorded on a local GPU with FLUX.2 klein" | live on the local GPU, FLUX.2 klein 4B |
| Typed fill on your own photo | says fills need the local GPU, with the two setup steps; no fake result | live on the local GPU |
| Undo/redo, IndexedDB cache, full-size export, saved looks without gen | live | live |

**Tests**

- `npm test`: 102 passed with `DARKROOM_PLAYWRIGHT` (30 of them need the headless browser). The content-edit cases
  cover:
  - mask grow/feather/blend, `on <surface>` masks, dropping SAM islands, the 768 → 1024 px sizes;
  - removal routing (local GPU or device), the GPU removal prompt, grouping areas into crops;
  - the crop round trip;
  - the CLIPSeg tokenizer;
  - the `gen` op guard;
  - the versioned cache key;
  - presets and links without gen;
  - the local endpoint client with a mocked fetch: success, timeout, missing endpoint → the run-it-locally message,
    upstream error;
  - replay loading: every recorded fill is on disk, and every fill a recorded look asks for has its recording and 4
    versions.
- `node scripts/e2e-gen.cjs`, production build, one muted headless Chromium:
  - **no endpoint (hosted mode): 19/19 pass** (before the quality pass).
  - **local endpoint, sd-server running: 17/17 pass** (removal on the local GPU: street 19.5 s, night crowd 13.5 s,
    chairs 11.3 s; fills 10–12 s).
  - The hosted run was not repeated after the quality pass; hosted mode still removes with MI-GAN as before.
  - Results: `docs/shots/gen/e2e-gen-{hosted,local}.json`.
- `node scripts/e2e.cjs` (the look checks) still passes on this branch.

**Timings (this machine)**

- **Browser removal:** 2.8–3.4 s on the sample photos and 3.6–5.0 s for "remove the chairs".
  - Headless Chromium, WebAssembly threads, no GPU.
  - The first run also downloads 28 MB (MI-GAN) + 139 MB (CLIPSeg) once; after that they come from the Cache API.
- **Local fill on an RTX 4060 8 GB:** 5.3–6.5 s per fill in the app. The first fill after the server starts takes
  10–17 s.
  - The server alone takes about 3 s at 512 px and 11.5 s at 1024 px.
  - The first request after the server starts takes about 12.5 s.
  - VRAM about 5 GB idle, 7.1 GB at 1024 px.

**Paths**

- `src/gen/`: models, the manager, masks, the cache.
- `src/server/gen.ts`, `src/app/api/gen/route.ts`: the local endpoint client.
- `src/rack/genViews.tsx`: the parts.
- `src/app/studio/Brush.tsx`: the brush.
- `public/recorded/`: 25 recorded fills, 4.5 MB.
- `scripts/gen-local.sh`: the GPU server.
- `scripts/record-fills.cjs`, `scripts/e2e-gen.cjs`, `scripts/serve-models.mjs`.
- `docs/shots/gen/`: screenshots.
- Model weights (not in git):
  - browser models, from Hugging Face on first use;
  - GPU weights in `~/.cache/darkroom-models/` (7.5 GB).

**Commands**

```sh
scripts/gen-local.sh                                   # FLUX.2 klein on 127.0.0.1:7861 (setup in docs/GENERATIVE.md)
DARKROOM_GEN_URL=http://127.0.0.1:7861 npm run dev     # fills on your photos
node scripts/serve-models.mjs                          # browser models from a local folder, for tests
NEXT_PUBLIC_DARKROOM_MODEL_BASE=http://127.0.0.1:7870 npm run dev
PLAYWRIGHT_MODULE=<path> DARKROOM_URL=<url> node scripts/e2e-gen.cjs
PLAYWRIGHT_MODULE=<path> DARKROOM_URL=<url> node scripts/record-fills.cjs   # server with DARKROOM_GEN_URL
```

**Live:** https://master.d1irw2e58xkecg.amplifyapp.com (Amplify, auto-builds from `master`). Live looks (10 per visitor per hour, 120 in total); no GPU there, so fills replay recordings and live fills are local. Checked 14 Dec: a non-sample photo got a live 12-control look in 12 s, one model call; the limit message shows on a 429.

**Film v3 (current)**

- **File:** `video/out/darkroom-demo-v3.mp4` (not in git). 61.9 s, 1920×1080, 30 fps, -16.0 LUFS, peak -1.5 dBFS.
- **Why:** v2 read like an ordinary AI photo editor. v3 opens on the model writing the interface.
- **Beats:**
  - hook: cold open on the brightened photo, close up, then the ask ("Ask for a look. Get the controls for it.");
  - card "The model writes the interface.";
  - split screen: the OpenUI Lang streaming in next to the rack it builds, with three line ↔ control pairs ringed;
  - card "Same photo. Three asks, three tools.";
  - one street photo, one ask at a time at full app size with a push in on each rack, then all three side by side: 90s film (knobs, curve), remove the tourists (chips, brush, wipe; local GPU), sunset
    sky (area chip, Reroll, versions; local GPU);
  - live follow-up "add a vignette I can control" adds a Vignette knob;
  - save + batch;
  - end card (no placeholder URL).
- **Details:** `video/FILM.md`. Stills: `video/out/stills/v3-*.jpg`. v1 and v2 are untouched; the previous v3 cut is kept locally as `darkroom-demo-v3-prev.mp4`.
- **Rebuild:** `FILM=v3 RENDER_MEM=5G RENDER_LOCK=<lock> ./render.sh` (three side-by-side clips need more than 3 GB).
- **Not done:** hovering a control doesn't yet highlight its lines in the Program tab. It was left out for time.

**Film v2**

- **File:** `video/out/darkroom-demo-v2.mp4` (not in git). 63.7 s, 1920×1080, 30 fps, -16.0 LUFS, peak -1.5 dBFS.
  Re-shot after the quality pass.
- **Beats:**
  - live indoor fix;
  - recorded 90s look with a Grain drag (0 calls);
  - the program;
  - the follow-up;
  - "Then change what is in the photo.";
  - live "remove the tourists", removed on the local GPU (note "On your device. 0 uploads. FLUX.2 klein, local GPU",
    29 s of waiting cut), then the before/after wipe;
  - live "replace the sky with a sunset, then a warm film look", filled on the local GPU (note "Generative fill:
    FLUX.2 klein, local GPU", 41 s of waiting cut);
  - undo through the drying line;
  - save look + batch;
  - end card.
- **Beat list and timings:** `video/FILM.md`. Stills: `video/out/stills/v2-*.jpg`. v1 is untouched.
- **Rebuild:** `FILM=v2 RENDER_LOCK=<lock> ./render.sh`.
- **Known in the film:** v2's end card shows a placeholder URL; v3 and later show the live one.

**What you need to do**

- Decide whether to merge `generative` into `master`. Nothing in the look flows changed, apart from the history
  snapshot fix (`NOTES.md`).
- The hosted deploy needs no new variables. The deploy must serve the COOP/COEP headers from `next.config.ts` (Amplify
  SSR does), and the browser models load from huggingface.co.
- CLIPSeg still misses most of the small pedestrians in the middle of the street sample; the brush covers them.
