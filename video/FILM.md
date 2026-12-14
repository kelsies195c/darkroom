# Demo film

## Film v5: say the edit, get the editor

`video/out/darkroom-demo-v5.mp4`: 62.0 s, 1920×1080, 30 fps, H.264 + AAC, voice Kokoro af_heart (`vo/lines-v5.json`), the same CC0 music bed (measured -16.0 LUFS integrated, true peak -1.4 dBFS). v1–v4 are untouched.

v3's style (screen recordings, the code, a voice-over, the music bed) with a different story. v3 still read like a photo editor with AI features; v5 says one thing: you say the edit you want, and OpenUI builds an editor for that edit. The three asks come right after the opening, and each caption names the editor that was built for it. Then the three side by side, then how (the program and the rack it renders), then the follow-up that grows the editor a control, then batch.

The takes are the v3 ones; nothing new was recorded. Nothing is sped up; cuts only skip model waits, GPU waits and develop flashes, and the source note says so. One still: in the side-by-side beat the removal take holds its last frame for 2.6 s (the take ends on the before/after wipe, which would show the tourists again), and the source note says that too. The MODEL CALLS counter comes from the recorder's ledger of POSTs to `/api/look`, as in v3.

| Time | Beat | On screen | Source | Voice |
|---|---|---|---|---|
| 0.0–5.3 s | hook | The dark, orange indoor sample; "fix this dark, orange indoor shot" is typed; the rack (Indoor Warmth) streams in and the photo develops. Caption "Say the edit." Counter 0 → 1. | v2-hook, live model, wait and flash cut | (0.5 s) Tell Darkroom the edit you want. |
| 5.3–8.6 s | card | "OpenUI builds an editor just for that edit." |  | (5.45 s) And Open U I builds an editor just for that edit. |
| 8.6–13.6 s | ask 1 | The whole app, then a push in on the 90s Film rack; the Grain knob is turned. Caption "“90s film” → a film editor: curve, grain, fade". Counter 0. | v2-film, recorded reply, knob live | (9.2 s) Ask for nineties film, and you get a film editor. |
| 13.6–20.6 s | ask 2 | "remove the tourists": push in on the person 1–4 chips, then the brush paints the people the word mask missed, then the before/after wipe. Caption "“remove the tourists” → a remover: people chips, a brush". Counter 1. | v3-remove, live model, FLUX.2 klein on a local GPU, waits cut | (14.1 s) Ask to remove the tourists, and you get a remover, with people chips and a brush. |
| 20.6–28.7 s | ask 3 | "replace the sky with a sunset": the sunset lands, push in on the Generative fill card, Make 4 versions, the four versions. Caption "“sunset sky” → a sky picker: four versions". Counter 1. | v3-sky, live model, FLUX.2 klein on a local GPU, waits cut | (21.2 s) Ask for a sunset, and you get a sky picker, painted on your own G P U. |
| 28.7–33.1 s | trio | The three takes side by side, each photo over the top of its rack, the ask above each. Caption "Three edits. Three editors. None existed before you asked." | the end of each take; the removal holds its last frame | (28.9 s) Three edits. Three editors. None of them existed before you asked. |
| 33.1–43.5 s | how | Program tab (left) and Controls tab (right) as the same 90s film reply streams; three pairs ringed together: the Curve line and the Film curve, `$exposure` and the Exposure slider, the Temperature line and its slider. Caption "The model writes each editor in OpenUI Lang". Counter 0. | v3-prog + v3-ctl, one recorded reply at its real timing | (33.5 s) The model writes each editor in Open U I Lang. Every line becomes a control. |
| 43.5–52.1 s | follow | "add a vignette I can control" under the 90s rack; the Vignette knob appears, ringed "New control", and is turned. Caption "Missing a control? Ask, and the editor grows one". Counter 0 → 1. | v3-follow, live model, real speed, no cuts | (43.9 s) Missing a control? Ask, and the editor grows one. |
| 52.1–57.0 s | batch | Save look; Batch… renders 4 other samples with it. Caption "Save the look, reuse it: 0 model calls". Counter 0. | v2-film | (52.4 s) Save the look and reuse it. Zero model calls. |
| 57.0–62.0 s | end | Darkroom, "Say the edit. Get the editor.", "Built with OpenUI", master.d1irw2e58xkecg.amplifyapp.com above github.com/kelsies195c/darkroom. |  | (57.5 s) Darkroom. Say the edit, get the editor. |

Stills: `out/stills/v5-*.jpg`.

Rebuild v5: `python3 -I timeline-v5.py`, voice (`FILM=v5 vo/make_vo.py <kokoro dir>`), then `FILM=v5 PART=150 RENDER_LOCK=<shared lock> ./render.sh` (`prep.py` honours a beat's `hold`; parts of 150 frames keep each Remotion process under a 3 GB cap).

## Film v4: problems first

`video/out/darkroom-demo-v4.mp4`: 62.7 s, 1920×1080, 30 fps, H.264 + AAC, no voice, the same CC0 music ("Chill lofi inspired" by omfgdude) as the whole soundtrack (measured -13.9 LUFS integrated, true peak -1.4 dBFS). v1–v3 are untouched.

v3 explained the product; v4 tells one evening of photo problems and lets the app handle each one. Each beat opens on a problem in a huge two-line headline (the second line in the safelight accent), with a clock in the corner. The footage is the real app, darkened, with a push-in and a band of light over the line that matters. The model-call counter appears only where it proves something. The ending flips from dark to light: what you keep or share, then the end card. The music is about 105 BPM (0.57 s a beat) and starts on its first beat, so every beat is a whole number of music beats and every cut lands on one. No beat is over 7 s; the code beat is 4.6 s.

The takes are the v3 ones (re-taken without the problem pins), recorded from this branch with a live model and `DARKROOM_GEN_URL` pointing at a local stable-diffusion.cpp server. Nothing is sped up; cuts only skip model waits, GPU waits and develop flashes, and the source note says so.

| Time | Beat | Headline | On screen | Source |
|---|---|---|---|---|
| 0.0–4.6 s | orange | Dinner looked cosy. / *The photo came out orange.* (6:42 PM) | The dark orange indoor sample, pushed in; "fix this dark, orange indoor shot" is typed. | v2-hook |
| 4.6–9.1 s | rack | Say what's wrong. / *Get controls for it.* | The rack streams in (Light, Tone) and the photo develops; light band on the new rack. | v2-hook, live model, wait and flash cut |
| 9.1–13.7 s | code | The model writes / *the interface.* | Program tab and Controls tab side by side as the same reply streams; band on the `Curve(...)` line and the Film curve it became. | v3-prog + v3-ctl, one recorded reply at its real timing |
| 13.7–19.4 s | film | Too crisp for a memory? / *Make it 90s film.* (7:31 PM) | 90s Film rack, push in on Grain; the knob is turned. Counter 0. | v2-film, recorded reply, knob live |
| 19.4–25.1 s | tourists | The street is full / *of tourists.* (8:12 PM) | "remove the tourists"; person 1–4 chips; band on the chips. | v3-remove, live model, FLUX.2 klein on a local GPU, waits cut |
| 25.1–30.2 s | paint | It missed two? / *Paint over them.* | The brush paints the two people the word mask missed; they are gone. | v3-remove |
| 30.2–35.9 s | sky | A plain blue sky. / *Ask for a sunset.* (9:20 PM) | "replace the sky with a sunset"; the sunset lands; band on the sky. | v3-sky, live model, local GPU, waits cut |
| 35.9–41.0 s | versions | Not quite it? / *Pick another version.* | Make 4 versions; four sunsets; band on the row. | v3-sky |
| 41.0–47.3 s | control | Missing a control? / *Ask, and it's there.* (10:31 PM) | "add a vignette I can control" under the 90s rack; the Vignette knob appears, ringed new, and is turned. | v3-follow, live model, wait and flash cut |
| 47.3–52.4 s | batch | Four more photos. / *Same look. Zero calls.* (11:05 PM) | Save look; Batch… renders 4 other samples. Counter 0. | v2-film |
| 52.4–57.0 s | keep | Keep the look. / *Or share it.* (11:58 PM) | Light: a print of the 90s result with Save look, Copy link, Batch… | a still from v2-film |
| 57.0–62.7 s | end | Darkroom. Ask for a look. / Get the *controls* for it. | Roll, "Built with OpenUI · the model writes the interface", master.d1irw2e58xkecg.amplifyapp.com · github.com/kelsies195c/darkroom |  |

Rebuild v4: `python3 -I timeline-v4.py`, then `FILM=v4 RENDER_LOCK=<shared lock> ./render.sh` (no voice step; `mix.py` uses the music alone when the timeline has no voice lines and normalises to the timeline's `lufs`).

## Film v3: OpenUI first

`video/out/darkroom-demo-v3.mp4`: 61.9 s, 1920×1080, 30 fps, H.264 + AAC, voice Kokoro af_heart (`vo/lines-v3.json`), the same CC0 music bed. v1 and v2 are untouched.

v2 read like an ordinary AI photo editor: the rack appeared already built and removal and fill took the second half. v3 puts the model writing the interface first. Every product shot is a real screen recording (`takes-v2.mjs`: v2-hook, v2-film, v3-prog, v3-ctl, v3-remove, v3-sky, v3-follow), served from this branch with `DARKROOM_GEN_URL` pointing at a local stable-diffusion.cpp server. Nothing is sped up; cuts only skip model waits, GPU waits and idle time, and the source note says so. The MODEL CALLS counter comes from the recorder's ledger of POSTs to `/api/look`; image-model requests are never counted.

| Time | Beat | On screen | Source | Voice |
|---|---|---|---|---|
| 0.0–5.3 s | hook | Cold open on the finished look, close on the photo: the indoor sample already brightened. Then the dark original with Roll's greeting and the "From the film" list, "fix this dark, orange indoor shot" typed, the rack streams in and the photo develops (the develop flash is cut). Caption "Ask for a look. Get the controls for it." Counter 0 → 1. | v2-hook, live model, wait cut; the first second is the take's own result; re-taken after the problem pins were removed | (1.1 s) Ask for a look, in plain words. |
| 5.3–7.5 s | card | "The model writes the interface." |  | (5.45 s) The model writes the interface, in Open U I Lang. |
| 7.5–19.5 s | split | Left: the Program tab, the OpenUI Lang of the 90s film look streaming in line by line. Right: the Controls tab, the same reply building the rack at the same moment. Then three pairs ringed together: the `tone = Section(... Curve(...))` line and the Film curve, `$exposure = -0.5` and the Exposure slider, the `color = Section(... Slider("Temperature" ...))` line and the Temperature slider. | v3-prog + v3-ctl: one recorded reply replayed at its real timing, two takes lined up on the replay's end | (10.5 s) Each line becomes a control as it streams in. A curve, a slider, a knob. |
| 19.5–21.5 s | card | "Same photo. Three asks, three tools." |  | (19.65 s) Same photo. Three asks. Three different tools. |
| 21.5–26.5 s | ask 1 | The whole app, then a push in on the rack: "make it look like a 90s film photo" builds a curve, sliders and Grain knobs, and a knob is turned. Counter 0. | v2-film, recorded reply, knobs live | (22.5 s) Film grain gets a curve and knobs. |
| 26.5–33.5 s | ask 2 | "remove the tourists": push in on the rack's person 1–4 chips, then on the photo as the brush paints the people the word mask missed, and the before/after wipe. Counter 1. | v3-remove, live model, FLUX.2 klein on a local GPU, waits cut | (27.1 s) Removal gets people chips and a brush. |
| 33.5–41.6 s | ask 3 | "replace the sky with a sunset": the sunset lands on the photo, then a push in on the sky chip, the Generative fill card with Reroll and Make 4 versions, and the four versions. Counter 1. | v3-sky, live model, FLUX.2 klein on a local GPU, waits cut | (34.1 s) A new sky gets versions, painted on your own G P U. |
| 41.6–43.4 s | trio | The three takes side by side, each photo with the top of its rack. Caption "Every request writes its own tool". | the last seconds of the three takes |  |
| 43.4–52.0 s | follow | Under the 90s film rack, "add a vignette I can control" is typed; the model adds `$vignette`, the vignette op and a Vignette knob to the Fade section; the rack scrolls to it, the app rings it as new, and it is turned. Counter 0 → 1. | v3-follow, live model, real speed, no cuts | (43.8 s) Ask for a control, and the model adds it to the rack. |
| 52.0–56.9 s | batch | Save look; Batch… renders 4 other samples with it, shown once all four thumbnails are in. Counter 0. | v2-film | (52.3 s) Save the look, and batch it. Zero model calls. |
| 56.9–61.9 s | end | Darkroom, "Ask for a look. Get the controls for it.", "Built with OpenUI · The model writes the interface", master.d1irw2e58xkecg.amplifyapp.com above github.com/kelsies195c/darkroom. |  | (57.4 s) Darkroom. Built with Open U I. |

The asks are shown one at a time at full app size, so each rack is readable at 1080p, then side by side for a moment; the earlier cut (three thumbnails for the whole beat) is kept locally as `darkroom-demo-v3-prev.mp4`.

Follow-ups could already add controls (the edit rules say how), so the prompt and the replays are unchanged.

Rebuild v3: serve the branch with `DARKROOM_GEN_URL` and `scripts/gen-local.sh`, record (`BASE=<app url> node takes-v2.mjs <take>`, `python3 -I encode.py takes/<take>`), `python3 -I timeline-v3.py`, voice (`FILM=v3 vo/make_vo.py`), then `FILM=v3 RENDER_LOCK=<shared lock> ./render.sh`.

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
