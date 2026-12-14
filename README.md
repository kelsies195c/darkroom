# Darkroom

Ask for a look. Get the controls for it.

**Try it live: [master.d1irw2e58xkecg.amplifyapp.com](https://master.d1irw2e58xkecg.amplifyapp.com)**. Demo film: [youtu.be/xpEHTInrUWg](https://youtu.be/xpEHTInrUWg). Ask for a look on your own photo there: the look model is live (10 looks per visitor per hour). There is no GPU there, so generative fill is local; the samples' fills replay recordings.

Darkroom is a photo editor in the browser. Drop in a photo and ask for a look in plain words: "make it look like a
90s film photo", "cinematic and moody, teal shadows", "fix this dark, orange indoor shot". The photo changes at once,
and a rack of controls built for that look slides in next to it: machined knobs, faders with painted tracks, a tone
curve, colour wheels, swatches. Every control is live. Turning a knob re-renders the photo on the GPU with no model
call. Follow-ups ("less grain, warmer") change only what they name. Save the result as a look and apply it to other
photos, or to a batch, without asking the model again.

The model writes the rack as an [OpenUI](https://openui.com) Lang program. It never sees the photo, only a short
text summary of it.

More than knobs:

- **Scopes that are controls.** A section gets a live screen for what it moves: a 100% loupe for grain and
  sharpness, a vectorscope (before in grey, now in colour) for colour, a histogram for light. Drag the histogram's
  shadows, exposure or highlights zone and the knob bound to it turns with you.
- **The focus point on the photo.** When a look blurs the background, its sharp centre is a puck on the photo. Drag
  it onto the face; the blur follows, no model call.
- **Share links.** Copy link puts the look (program and knob positions, compressed) in the URL fragment. Whoever
  opens it gets the same rack on their own photo. A link never carries a photo.
- **Content edits.** "Remove the tourists", "replace the sky with a sunset", "put the dog on a snowy field".
  - The same model writes `gen` ops and the rack gets their parts: area chips and a brush, the result with Reroll, a
    blend, 4 versions to pick from, and a note saying where each edit ran.
  - Word masks run in your browser (CLIPSeg, with SlimSAM tracing exact edges).
  - Removal runs in your browser (MI-GAN), or on your own GPU when one is connected (FLUX.2 klein 4B).
  - Fills run on your own GPU.
  - Saved looks and links never carry them. See [Content edits](#content-edits).
- **Roll**, a film canister, says hello in the empty rack, wobbles while a look develops, cheers when it lands.

![Darkroom, a 90s film look on a street photo](docs/shots/street-90s-1440-done.jpg)

## Try it

- **Live:** https://master.d1irw2e58xkecg.amplifyapp.com (Amplify, builds from `master`). Live looks, 10 per visitor per hour; fills replay recordings.
- **Demo film (62 s):** https://youtu.be/xpEHTInrUWg, beat list in [`video/FILM.md`](video/FILM.md) (v5)
- **Locally:**

  ```sh
  npm install --no-audit --no-fund
  # any OpenAI-compatible endpoint; without these the app plays the 8 recorded looks only
  export OPENUI_LLM_API_BASE=...  OPENUI_LLM_API_KEY=...  OPENUI_LLM_MODEL=...
  npm run dev        # http://localhost:3210
  ```

  `scripts/dev.sh` does the same and loads the three variables from a file named by `DARKROOM_ENV` without printing
  them.

Keys: hold `\` for the original, `Z` / `Shift+Z` undo and redo, `E` export, `/` the prompt. Knobs take arrow keys,
Page Up/Down, Home/End; double-click resets one to the look's starting value.

## How a rack is composed

This is the program the model wrote for "make it look like a 90s film photo" on the street sample (a recorded
reply, replayed in the app):

```
root = Rack("90s Film", "Soft contrast, faded highlights, subtle blue-green cast, and fine grain for analog nostalgia.", recipe, [tone, color, grain, fade])
$exposure = -0.5
$temp = 47
$tint = -8
$fade = 0.4
$grain = 0.4
$grainSize = 1.8
$curve = [[0, 0.05], [0.3, 0.28], [0.7, 0.72], [1, 0.88]]
$leak = "#93c8f9"
$wipe = 0
recipe = [{op: "exposure", ev: $exposure}, {op: "wb", temp: $temp, tint: $tint}, {op: "curve", rgb: $curve}, {op: "fade", amount: $fade}, {op: "grain", amount: $grain, size: $grainSize, roughness: 0.6}, {op: "leak", amount: 0.15, color: $leak, angle: 30, spread: 0.6}]
tone = Section("Tone", [Curve("Film curve", $curve, "rgb"), Slider("Exposure", $exposure, -1.5, 0.5, 0.05, " EV", "mono")])
color = Section("Color", [Slider("Temperature", $temp, -50, 80, 1, "", "temp"), Slider("Tint", $tint, -50, 50, 1, "", "tint")])
grain = Section("Grain", [Knob("Grain", $grain, 0, 1, 0.01, "", "lg"), Knob("Grain size", $grainSize, 0.5, 4, 0.1)])
fade = Section("Fade", [Knob("Fade", $fade, 0, 1), Swatch("Leak color", $leak, ["#93c8f9", "#7ab6f9", "#83bdf9", "#ff6a2b", "#ff4a24"])])
```

- `recipe` is an ordered stack of generic image ops (21 of them: exposure, white balance, tone curve, colour wheels,
  split toning, HSL bands, generated 3D LUTs, halation, bloom, grain, light leak, background blur, crop, and more).
  The statements stream in order, so the photo changes before the controls arrive.
- Each `$state` is a starting value. A control binds it (`Knob("Grain", $grain, ...)`) and the recipe reads it
  (`amount: $grain`). Turning the knob writes `$grain`; the OpenUI runtime re-evaluates the recipe and the WebGL
  pipeline redraws. No model call.
- The rack is composed from the same small parts every time: Knob, Slider, Curve, ColorWheel, Swatch, Toggle,
  Segmented, BeforeAfter, Histogram, Section, Row, Stack, Text, Tag, Button. "Cinematic and moody, teal shadows" on
  another photo comes back as colour wheels, a LUT picker and contrast faders instead.
- The follow-up "less grain, warmer" came back as two lines, merged into the program above:

  ```
  $grain = 0.25
  $temp = 58
  ```

  Only those two controls change (they get a spotlight and their needles glide); every other control keeps where
  the user left it.
- Tools the program can call: `Query("image.stats")` (a live histogram and clipping readout), `Query("presets.list")`,
  `Mutation("preset.save")`, `Mutation("export")`, `Mutation("recipe.reset")`.

The system prompt is generated from the component library with lang-core's prompt tooling plus an op catalog built
from the engine's op table: [`docs/system-prompt.md`](docs/system-prompt.md).

## Architecture

```
browser                                                              server (Next.js route)
───────                                                              ──────────────────────
photo ─▶ decode (EXIF orientation) ─▶ WebGL2 pipeline ◀── recipe     POST /api/look
            │                            ▲                ▲          rate limits (per IP, global)
            ▼                            │                │          streams the model's reply
      image stats ──▶ 5-line text ───────┼── prompt ──────┼────────▶ OpenAI-compatible endpoint
                                         │                │
                 OpenUI Renderer ◀── guard + self-heal ◀──┴── streamed OpenUI Lang
                 (rack, $state)          │ one repair round, then a safe fallback rack
                       │                 ▼
                       └──▶ knobs write $state ─▶ recipe re-evaluated ─▶ redraw (no model)
```

- **Engine** (`src/engine`): one fragment shader generated per recipe shape (knob moves only change uniforms), blur
  levels computed once per photo for the spatial ops, generated 33³ LUTs, an exact CPU twin of every op for tests.
  Full-size export renders in 2048 px tiles on an OffscreenCanvas.
- **Rack** (`src/rack`): the component library (react-lang `createLibrary`), the guard (known ops, ranges, every
  control bound to a $state the recipe really uses, checked by perturbing each one), the self-heal for the model's
  common binding slips, follow-up merging, replays.
- **Looks** (`src/lib/presets.ts`): a saved look is the program with the user's values baked in, plus a thumbnail, in
  localStorage; export/import as a JSON file; batch output as a zip.
- **Scopes** (`src/rack/scopes.tsx`): which section shows which scope, and which knob a drag
  moves, comes from `stateTargets`: each $state is nudged once and the recipe parameters that change are recorded.
  A small bridge in the rack can set any $state from outside its control, so the knob turns with the drag.
- **Share links** (`src/lib/share.ts`): `#look=` + deflate-raw + base64url of the baked program (about 800
  characters); opened links go through the same guard as imported files.
- **Replays**: 8 looks (each with a follow-up) recorded from the live model with their chunk timings, streamed back
  through the same guard and renderer. The app works without a model; replays count 0 model calls.

## Content edits

| | Where it runs | Model |
|---|---|---|
| Word masks ("sky", "person", "chairs") | your browser | CLIPSeg (Apache-2.0) |
| Exact edges for fills | your browser | SlimSAM (Apache-2.0) |
| Removal | your browser, or your own GPU when one is connected | MI-GAN (MIT), or FLUX.2 [klein] 4B |
| Generative fill | your own GPU, through `scripts/gen-local.sh` | FLUX.2 [klein] 4B (Apache-2.0) |

- **On the hosted demo** the look model is live, limited to 10 looks per visitor and 120 in total per hour; past the
  limit, replays and saved looks keep working. There is no GPU: removal and word masks run in your browser, and a
  typed fill builds the look part with a note that fill needs a local GPU. The examples replay the model's recorded
  reply and the fills recorded on a local GPU with the same model, labelled as recorded. The rack's first list, "From
  the film", holds every look and edit the demo film shows.
- **To fill your own photos, and remove with FLUX:**
  1. Run `scripts/gen-local.sh` once its weights are in place.
  2. Start Darkroom with `DARKROOM_GEN_URL=http://127.0.0.1:7861`.
- **More:** setup, how the layers blend and export at full size, timings and the known limits are in
  [`docs/GENERATIVE.md`](docs/GENERATIVE.md).

![Replace the sky with a sunset: a recorded fill with its four versions](docs/shots/gen/fill-versions-1440.png)

## Privacy

Photos never leave the browser. Decoding, editing, the histogram, removal, word masks and export all run locally; the
model receives a five-line text summary (size, brightness, contrast, colour cast, dominant colours), the prompt, and,
when the word-mask model is loaded, a segment line ("sky 31%, person ×3"). A generative fill (or a removal, when a GPU
is connected) sends a crop around the area to your own local GPU endpoint, nowhere else. Exports carry no EXIF, so no location data goes out with them.

## Tests

`npm test`: 100 vitest tests (30 of them need the headless browser). Every op's shader is compared with its CPU reference on small images in headless Chromium
(set `DARKROOM_PLAYWRIGHT` to a Playwright module path; skipped otherwise), plus the guard, the self-heal, the
prompt being up to date, a preset round trip with 0 model calls, a follow-up edit, the rate limiter, share links, the $state map, and the
content edits: mask grow/feather/blend against CPU references, `on <surface>` masks, the 768 → 1024 px crop sizes,
the crop round trip, CLIPSeg's tokenizer, the `gen` op guard, the versioned cache key, removal routing (GPU or
device), saved looks without gen layers, the local endpoint client with a mocked fetch (no network), and the recorded
fills matching the looks that replay them.
`node scripts/e2e.cjs [--live]` drives the built app end to end and writes the screenshots in `docs/shots/`;
`node scripts/e2e-gen.cjs` does the content edits (removal, masks, undo, export, local or recorded fills) into
`docs/shots/gen/`.

## Limits

HEIC is not decoded (there is no small, permissively licensed decoder); the app asks for a JPEG, PNG or WebP instead.

## Credits

Sample photos: CC0 / public domain from Wikimedia Commons, listed in [`CREDITS.md`](CREDITS.md). Film music: "Chill
lofi inspired" by omfgdude (CC0, OpenGameArt). Voice: Kokoro-82M (Apache-2.0), generated locally.
