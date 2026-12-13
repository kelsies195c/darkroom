# Self-review

A harsh read of Darkroom as a judge would meet it, written after the end-to-end runs and the screenshots in
`docs/shots/`. Each item says what was wrong, and what was done about it or why it stays.

## Fixed during the polish passes

1. **The photo overlapped the prompt on near-square photos.** The preview fit the stage's border box, not its content
   box, so the night street (2000×1744) ran 40 px under the dock. Now it fits inside the padding at every width.
2. **Redo after a follow-up brought back the label but not the values.** The history entry was snapshotted one frame
   before the store caught up with the follow-up's new values. The follow-up now records its own snapshot. The e2e run
   checks undo and redo of a follow-up.
3. **Knobs in a section stacked in one tall column.** A Section now flows like a row: knobs, wheels and toggles share
   lines, faders and curves take a full line. Wide parts inside a Row also take a full line.
4. **A follow-up made needles jump.** The controls a follow-up changes now glide to their new values while their
   spotlight is on (the photo has the new value at once; only the needle animates). Reduced motion turns this off.
5. **The rack said "drag on the photo", but only the small handle dragged.** Any drag on the photo now moves the
   before/after split, and comparing no longer adds history entries.
6. **"My looks" was unreachable below 1180 px.** The rail hides there; a Looks button in the top bar opens it as a
   drawer (phones included).
7. **Half of some live asks needed a second model call.** The model often bound a control to a literal
   (`Knob("Clarity", 0.2, ...)`) or to a $state it never declared. A deterministic self-heal now fixes these when the
   recipe holds exactly one matching literal; the repair round stays for everything else. In a live probe the share
   of asks needing a repair went from about half to none of six.
8. **Live looks were timid.** The teal grade barely tinted the shadows: the lift wheel's colour scale was too small
   (about 0.07 at full saturation). It is now 0.4 of the wheel's saturation, and the prompt asks the model to commit
   to a look at its starting values (the user can turn it down).
9. **The prompt's worked examples were the demo looks.** The model copied their racks. The examples are now three
   looks the demo never asks for.
10. **The follow-up placeholder always said "less grain, warmer"**, even under a teal grade. It now suggests the
    recorded follow-up of the current look, or "a little warmer".
11. **The studio read like a chat app.** A centred pill prompt with a round send button, suggestion pills above it,
    a marketing headline in the empty rack and a tagline in the top bar. Now: the prompt is a square command line
    (Look / Adjust, then Develop), the recorded looks are a list in the empty rack with the rack name each one
    produced, sections are flat panels divided by rules instead of a stack of cards, Controls / Program are plain
    tabs, and the privacy line moved to an edge print under the photo (frame number, step, size, "stays on this
    device"). The My looks rail only takes room once a look is saved; until then it is a drawer.
12. **It still looked like every dark editor.** The studio moved to warm photo-paper surfaces with the photo as a
    print on the table (white border, soft shadow), dark film for the history strip and the model-call counter, dark
    instruments (knobs, curve, histogram, program) on paper, and a mascot: Roll, a film canister who greets you in
    the empty rack, wobbles while a look develops, cheers when it lands and looks crossed when something fails.

- **The model still chooses.** Two asks for the same look give two different racks; sometimes a defining ingredient
  is a fader where a knob would read better, and once the 90s film rack came back without a grain control. The guard
  checks that every control works, not that the rack is the best one.
- **A saved look is fixed values.** Applied to a darker photo, its exposure is still the exposure it was tuned with.
  Per-photo adaptation (re-running the neutral starting points under the look) would help batches of mixed photos.
- **Frame times were measured headless.** Dragging a knob holds 60 fps (16.7 ms median frame interval) in headless
  Chromium on SwiftShader, and on the integrated and discrete GPUs of the build machine. No phone was measured.
- **A follow-up costs a model call even for "a bit more grain".** That one could be a local nudge; it isn't.
- **HEIC is refused** with a message (no small, permissively licensed decoder exists); iPhone users must share as JPEG.
- **The light theme was checked by numbers, not by eye only.** Body and secondary text pass WCAG AA on every surface
  (4.5:1 and up, the red label on the control surface 5.0:1, white on the red button 4.9:1); the green lock icon is
  3.5:1, which is enough for a non-text mark.
- **The program view is read-only.** You can read the OpenUI Lang the model wrote, with live values, but not edit it.

## Content edits: a judge's pass (branch `generative`)

This is a first-time judge opening the hosted demo with no GPU, then a local run with one. The screenshots are in
`docs/shots/gen/`.

**What lands.**

- "Remove the tourists" empties the street in about 3 s, in the browser, with a note that says so.
- The rack the model writes for it is a real OpenUI rack:
  - chips for each area found;
  - a brush for what was missed;
  - a strength;
  - four versions.
- A sunset sky lands under a film look that stays fully knob-driven.
- Undo to the original and redo brings the layer back from the cache, with no new work.
- Exports are full size with the edit blended in.
- Saved looks and links drop the edit, so a look still works on any photo.

**Problems a judge would have hit, and what was done.**

1. **Distant people stayed in the photo.** A whole-frame CLIPSeg pass found one blob. Now 12 overlapping tiles plus a
   lower bar find four areas on the street sample. The brush covers the rest, and the e2e run paints one.
2. **One big removal crop smeared the bus stop.** Each area is now removed on its own small crop.
3. **The new sunset came out blue-green.** Colour matching ran over the whole patch. Now it runs only in a narrow band
   at the seam.
4. **A ring of the old hedge or grass stayed around the statue and the dog.** Region masks now reach a few px past the
   edge, and "not dog" masks shrink the subject before inverting it.
5. **The model removed the dog in order to "put the dog on snow"**, and repainted a whole night street after a
   removal. The prompt rules fixed both, and the recordings were redone.
6. **"Remove the chairs" masked the table.** The model picked the nearest word from the scan list. "chair" is now
   scanned, and the rule says the mask names the thing itself.
7. **Redo sometimes brought back nothing.** An ask's history entry was read from state one frame late. This bug is
   older than the content edits; their e2e found it. Entries now carry their own snapshot.
8. **The brush's "Use selection" did nothing.** The stage's wipe drag caught the pointer. The brush layer now keeps
   its pointer events.
9. **A hidden "1 Issue" badge in dev.** ONNX Runtime logged a harmless shape warning as a console error. Its log level
   is raised.
10. **Two ONNX runs at once failed** ("Session already started") when the photo summary scan and a removal overlapped.
    Runs now go through one queue.
11. **On the hosted demo a fill had nowhere to run.**
    - The sample fills now replay real recorded results, labelled "Recorded on a local GPU with FLUX.2 klein".
    - A typed fill on a photo without a recording says how to run it locally, on the layer itself.
    - Nothing is faked; the e2e run checks that no fill shows as done.
12. **Before/after showed the removal on both sides.** The wipe compared against the edited source. The pipeline now
    keeps the photo as opened for the "before" side.
13. **The drying line kept the last photo's prints** after opening another photo. A new photo now starts its own
    line.
14. **A street with its tourists removed was titled "Quiet Landscape".**
    - The context called the frame "landscape" (orientation); it now says "horizontal frame".
    - The follow-up "a little warmer" had added a whole-frame fill after the removal; a rule now keeps gen ops as they
      are in look follow-ups.
    - The reply was re-recorded.
15. **A cached removal lost its area chips on a fresh page.** The areas are now found again after the cached result
    shows.
16. **"On your device. 0 uploads." was said twice** in a removal rack. It is now said once, on the layer.
17. **The fills looked soft, and every fill had a halo.**
    - A side-by-side comparison across 6 samples × 5 setups showed the fix: larger fills, 768 → 1024 px.
    - The halos came from the seam colour correction. It is gone, and fill masks are traced by SlimSAM.
    - The lighthouse, the dog's fur, the statue and the mountain line are clean now (`NOTES.md`, quality pass).
18. **"Put a vase of tulips on the table" gave a vase without tulips.** The mask clipped the bouquet. `on table` now
    includes the space above the table.
19. **Removing a crowd left a smeared band.** With a local GPU, removal now runs on FLUX.2 klein and the night street
    comes back empty. The hosted demo keeps MI-GAN in the browser.

**What stays (said in docs/GENERATIVE.md).**

- CLIPSeg misses small, distant people (the middle of the street sample). The brush covers them.
- Without a GPU, a large removal (a crowd) still leaves a smooth patch: MI-GAN is a fast inpainter, not a generator.
- On a local GPU, a fill takes 10–15 s and a removal 10–40 s. That is the cost of the larger, sharper results.
- A visitor to the hosted demo can't make a new fill. That is the honest cost of running fills only on a local GPU.
