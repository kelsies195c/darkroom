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
| 7b. Pins, scopes, drags, links | done | Problem pins on the photo (re-checked per frame), section scopes (loupe, vectorscope, draggable histogram), the blur focus as a puck on the photo, share links. |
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
recorded looks. The live URL in the README and the film's end card is a placeholder until then.
