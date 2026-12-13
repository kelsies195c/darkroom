# Demo film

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
