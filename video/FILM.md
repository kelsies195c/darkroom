# Demo film

## Film v2 (branch `generative`)

`video/out/darkroom-demo-v2.mp4`: 63.7 s, 1920×1080, 30 fps, H.264 + AAC, voice Kokoro af_heart (`vo/lines-v2.json`), the same CC0 music bed. Film v1 below is untouched.

Every product shot is a real screen recording of the current app after the quality pass (`takes-v2.mjs`: v2-hook, v2-film, v2-remove, v2-sky), built from this branch and served with `DARKROOM_GEN_URL` pointing at a local stable-diffusion.cpp server (`scripts/gen-local.sh`). Nothing is sped up; cuts only skip model waits, GPU waits and idle time, and the source note says how long. The MODEL CALLS counter comes from the recorder's ledger of POSTs to `/api/look` (`timeline-v2.py` copies it into `film/src/timeline-v2.json`); requests to the local image model (`/api/gen`) are logged apart and never counted as model calls.

| Time | Beat | On screen | Source note | Voice |
|---|---|---|---|---|
| 0.0–6.2 s | hook | Indoor sample with its two pins. "fix this dark, orange indoor shot" is typed; the room brightens and the rack (Indoor Warmth) streams in. Counter 0 → 1 at Enter. | Live model, real speed. The model wait is cut. | (0.4 s) A dark, orange room. Ask for a fix, in plain words. |
| 6.2–8.6 s | card | "Ask for a look. Get the controls for it." |  | (6.35 s) Ask for a look. Get the controls for it. |
| 8.6–15.5 s | film1 | Street sample: the recorded 90s film look develops in. The camera pushes onto the Grain knob as it is dragged; caption "Turning a knob: 0 model calls". | Replay of a recorded model reply, at its real timing | (8.8 s) This rack was written for a nineties film look. Turning a knob needs no model call. |
| 15.5–19.7 s | program | The Program tab: the OpenUI Lang the model wrote, `$state` lines with the live values; the camera pans down the code. | Replay of a recorded model reply | (15.7 s) The rack is a program in Open U I Lang. |
| 19.7–24.9 s | follow | "less grain, warmer" typed under the same rack; the app's spotlight marks Temperature (+47 → +58), ringed "Changed". Counter stays 0: the replay carries a recorded answer to this follow-up. | Recorded follow-up reply, replayed at its real timing | (20.1 s) Less grain, warmer. Only the changed values come back. |
| 24.9–26.9 s | card | "Then change what is in the photo." |  | (25.05 s) Then change what's in the photo. |
| 26.9–36.2 s | remove | Street sample, "remove the tourists" typed (live). The rack (Remove Tourists) streams in; push onto the pavement; jump cut over the wait: the people are gone, the chips read person 1–4, "FLUX.2 klein · local GPU · 0 uploads · 19.4 s". Pull back onto the photo and drag the before/after wipe across it: the tourists come back on the Before side and go again. Counter 0 → 1. | On your device. 0 uploads. FLUX.2 klein, local GPU. Live, 29 s of waiting cut. | (27.3 s) Remove the tourists. Flux two Klein repaints the street on your own G P U. Nothing is uploaded. |
| 36.2–47.3 s | sky | Landscape, "replace the sky with a sunset, then a warm film look" typed (live). The rack (Sunset Sky) streams in with a Generative fill card; push onto it: sky 14% found on the device, "Painting it on the local GPU…". Jump cut: the sunset is in, the card reads FLUX.2 klein · local GPU · 0 uploads. Pull back onto the photo. Counter 0 → 1. | Generative fill: FLUX.2 klein, local GPU. Live, 41 s of waiting cut. | (36.7 s) Replace the sky with a sunset. The fill runs on that G P U too, with clean edges. |
| 47.3–53.1 s | undo | The drying line: the Original print is clicked (blue sky, empty rack), then the edited print (the sunset comes back from the cache, no call). Rings mark the clicked print. Counter stays 1. | Real clicks: the original print, then the edit again | (47.6 s) Every step hangs on the drying line. Back to the original, then forward again. |
| 53.1–58.1 s | batch | Save look on the 90s film rack; it lands in My looks; Batch… renders 4 other samples with it. Counter 0. | Applied from the saved program and values, in the browser | (53.4 s) Save the look, and batch it. Zero model calls. |
| 58.1–63.7 s | end | Darkroom, the safelight rule, "Ask for a look. Get the controls for it.", "Built with OpenUI · Masks in your browser · Edits on your own GPU", live URL placeholder, github.com/kelsies195c/darkroom. |  | (58.6 s) Darkroom. Built with Open U I. |

Live vs recorded: hook, remove and sky are live asks to the text model (3 requests, no repair round); the removal (2 crops, 19.4 s on the GPU) and the sky fill (30.6 s, the first fill after the server sat idle) are live FLUX.2 klein runs on the local GPU. film1, program and follow are a replay of recorded model replies; undo and batch make no model call.

Mix: -16.0 LUFS integrated, peak -1.5 dBFS, the music ducked under the voice. Stills: `out/stills/v2-*.jpg`.

Rebuild v2: build and serve the branch with `DARKROOM_GEN_URL` set and `scripts/gen-local.sh` running, record (`BASE=<app url> node takes-v2.mjs <take>`, `python3 -I encode.py takes/<take>`), `python3 -I timeline-v2.py`, voice (`FILM=v2 vo/make_vo.py`), then `FILM=v2 RENDER_LOCK=<shared lock> ./render.sh`.

## Film v1

`video/out/darkroom-demo.mp4`: 61.9 s, 1920×1080, 30 fps, H.264 + AAC, voice Kokoro af_heart, CC0 music bed.

Every product shot is a real screen recording of the app (`takes.mjs`: hook, film, teal, phone). Nothing is sped up; cuts only skip the model wait and idle time. The MODEL CALLS counter comes from the recorder's ledger of POSTs to `/api/look` (`timeline.py` copies it into the timeline).

| Time | Beat | On screen | Source note | Voice |
|---|---|---|---|---|
| 0.0–5.9 s | hook | Lamp-lit room (indoor sample). "fix this dark, orange indoor shot" is typed; the room brightens and the orange cast eases, then the rack streams in. Counter 0 → 1 at Enter. | Live model, real speed. The model wait is cut. | (0.4 s) A dark, orange room. Ask for a fix, in plain words. |
| 5.9–8.3 s | card | Sentence card: "Ask for a look. Get the controls for it." |  | (6.0 s) Ask for a look. Get the controls for it. |
| 8.3–15.3 s | film1 | Street sample: the recorded 90s film look streams in (curve, faders, Grain knobs). Camera pushes onto the Grain knob as it is dragged; caption "Turning a knob: 0 model calls". | Replay of a recorded model reply, at its real timing | (8.5 s) This rack was written for a nineties film look. Turning a knob re-renders the photo, with no model call. |
| 15.3–20.3 s | program | The Program tab: the OpenUI Lang the model wrote, $state lines with live values, the recipe, the Sections; camera pans down the code. | Replay of a recorded model reply | (15.4 s) The rack is a program in Open U I Lang. Each control binds a state the recipe reads. |
| 20.3–27.3 s | follow | "less grain, warmer" typed under the same rack; only Temperature and Grain change, ringed "Changed", the rest dimmed and unchanged. Counter 0 → 1. | Typed follow-up, live model, real speed | (20.9 s) Less grain, warmer. Only the changed values come back. The rest stays where you left it. |
| 27.3–32.8 s | racks | Two racks side by side: the 90s film rack (left) and the live "cinematic and moody, teal shadows" rack on the lake (right) streaming in: colour wheels and a LUT mix instead of a curve and grain. | Left: the recorded look above. Right: a live ask on another photo. | (27.5 s) A different look gets a different rack, built from the same parts. |
| 32.8–38.8 s | wipe | Before/after split dragged across the lake photo; camera pushes onto the photo. | Real drag, real speed | (33.0 s) Drag across the photo to compare before and after. |
| 38.8–44.8 s | batch | Save look on the 90s film rack; it lands in My looks; Batch… opens with 4 other samples rendered with the look. Counter stays 0. | Applied from the saved program and values, in the browser | (39.0 s) Save it as a look, and apply it to a whole batch. Zero model calls. |
| 44.8–51.9 s | phone | 390 px phone in a bezel: a recorded food look streams into the bottom sheet, the sheet opens, a knob is turned. Words: "On a phone, the rack is a sheet." | 390 px phone. Replay of a recorded model reply. | (45.2 s) On a phone, the rack becomes a bottom sheet. |
| 51.9–56.3 s | export | Export (E): the photo develops in from dark under the safelight, the full-size file downloads. Caption "Your photo never leaves the browser". | Full-size export, rendered in the browser | (52.0 s) Photos never leave the browser. The model only reads a short text summary. |
| 56.3–61.9 s | end | End card: Darkroom, the safelight rule, "Ask for a look. Get the controls for it.", "Built with OpenUI · Photos stay in your browser", live URL placeholder, github.com/kelsies195c/darkroom. |  | (56.8 s) Darkroom. Built with Open U I. |

Rebuild: record (`node takes.mjs <take>`, `python3 -I encode.py takes/<take>`), `python3 -I timeline.py`, voice (`vo/make_vo.py`), then `RENDER_LOCK=<shared lock> ./render.sh`.
