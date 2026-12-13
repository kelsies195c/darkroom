# What makes a UI feel crafted, and what Darkroom should take from it

Research notes, December 2026. Four references: the Wat hackathon entry, plus three shipped products
known for tactile, hardware-feeling UI. Every technique is something you can see or measure, not an adjective.

## 1. Wat (the competitor)

- Repo: https://github.com/ChloeVPin/Wat · site https://ohwat.vercel.app · demo https://ohwat.vercel.app/demo
- What it is: a terminal plus a panel. When a command fails, the panel draws one screen that fixes it.

**What the demo recording shows** (2160×1194 MP4 in the README, 25 s):
- Two panes on a faint graph-paper wall. On the left, a dark terminal window (rounded, macOS traffic
  lights, a small yellow duck in the title bar). On the right, a light "paper" panel whose border is a
  hand-drawn, slightly wobbly rectangle. There are no drop shadows. The depth comes only from the dark pane against the light one.
- Panel header: duck, then `$ npm run dev` in mono, then `exit 1` in red. Once fixed, `exit 1` is struck out with a hand-drawn line.
- Title "Port 3000 is taken" is ~30 px in a bold handwriting face (Shantell Sans). Under it is the raw error in
  mono, with the key token `EADDRINUSE` circled in red pen.
- A data-driven scene: a ghost named "old-landing", with the note "asleep 3 days", sleeps on a box labelled
  `3000` with "Zz" drifting up. A worried duck with a red "?" stands beside it. After the fix the ghost is
  gone, the box says "free" and the duck stands calm.
- Buttons are hand-drawn rectangles. The primary one is filled with diagonal yellow highlighter hatching
  and has a `↵` glyph. On click it turns into red hatching that reads "Stop old-landing?" with the
  sub-line "node · pid 48211" and a "Cancel" link. A mono line under it shows the exact command
  (`$ kill 48211 && npm run dev`).
- Disk screen: a huge "41.2" (~70 px, heavy) with a yellow marker underline, then "GB of old junk" small
  beside it. Below that is a treemap of hand-drawn boxes with yellow hatching for "selected", and a checkbox list with
  bold names and right-aligned sizes. Freed folders fly into a drawn trash bin whose lid opens.
  The button becomes a green-outlined "✓ Moved to Trash".
- Footer, always present: "What wat sent", "Undo", "Recorded response". Small grey text that shows the app is being honest about what it did.

**How it is built** (from its source):
- Every box, button and picture goes through rough.js. The seed comes from what the shape is and what it
  says, so the wobble is identical on every render and nothing jitters while text streams in.
- The motion has one idea, written in a code comment: "things are drawn in front of you". Outlines are
  inked stroke by stroke (`stroke-dashoffset`). Hatching is scribbled in (hachure gap 5.5, angle −52°,
  weight 2.6). A press redraws the box with a new seed. A screen change is an eraser wipe:
  `@property --wipe` drives `clip-path` over 520 ms `cubic-bezier(.45,.05,.4,1)`, with a pink eraser
  sprite that scrubs and drops little "crumb" particles.
- The mascot has states tied to what the app is doing: idle bob (3.4 s, 1.5 px), a blink every 4.8 s, a peck while the model is
  writing (420 ms), a hop with squash on success (600 ms), a shake on failure. Physical actions use squash and stretch
  (a bin lands with `scale(1.08,.9)`, a lid springs open with `cubic-bezier(.3,1.5,.5,1)`).
- The palette is named after stationery: paper `#fbfaf6`, grid line `#eef0f3` every 22 px, ink `#262a33`,
  highlighter `#ffcf33`, pen red `#cf3b27`, tick green `#26915a`, biro blue (used only for the focus ring), eraser pink.
  Each colour has one job: yellow = proposed action, red = asks before acting, green = done.
- The details stay in the same hand. A custom subset font redraws ✓ ← → ↵ ⌘ and similar glyphs to match the handwriting. The
  scrollbar thumb and the focus ring have deliberately uneven border-radii. Reduced motion shows the finished
  drawing at once, with no half-drawn frames.

**Why it works:** one metaphor (pen on paper) runs through everything: type, borders, fills, icons, motion,
mascot and even the scrollbar. Nothing in it looks like a stock component. The illustrations carry real data (port number, process
name, age, GB). The motion always means something: ink appears because the app is writing.

## 2. Halide Mark II (Lux), iPhone camera

- https://www.lux.camera/pro-camera-action-introducing-halide-mark-ii/
- https://developer.apple.com/news/?id=x6bv1a36 (Apple "Behind the Design")

What it does: a pro camera that feels like holding a mechanical camera without looking like a cockpit.
The team explicitly rejected apps that "looked like flight simulators with lots of dials".

Techniques:
1. **One accent colour, for active state only.** "A single yellow highlight color … used to indicate active
   state", described as an homage to classic cameras. Everything else is greyscale. They also learned that colour
   alone failed (a user misread RAW's off state), so active buttons change shape as well as colour.
2. **A custom typeface that imitates etched camera markings.** "Ambrotype" (regular, bold, mono) is modelled on text
   engraved on film cameras. The icons were redrawn to match the type weights, so glyphs and icons read as one set.
3. **Tools that appear only while you use them.** Dragging the focus dial opens a magnified Focus Loupe,
   and letting go closes it. The tool exists only while your hand is on the control.
4. **Controls that teach.** Tapping a dial icon briefly shows what it does, so the jargon is learned in place.
5. **Scopes placed where the hardware leaves room.** The histogram or waveform sits beside the notch, and the
   thumbnail's corner radius matches the screen's. Small scopes can be enlarged. Colour zebras code the clipping
   (yellow = red+green clipped, grey = all channels).
6. **Detents you can feel.** Reviewers single out subtle haptics on the dials. Every step of a turn has a physical click.

## 3. Teenage Engineering: OP-1 field and EP-133 K.O. II

- https://teenage.engineering/products/ep-133 · https://teenage.engineering/products/op-1
- OP-1 guide, encoders and layout: https://teenage.engineering/guides/op-1/original/layout

What it does: synths and samplers whose screens and product pages are as designed as the hardware.

Techniques:
1. **Colour-coded knobs mapped to on-screen graphics.** The four encoders are blue, ochre, grey and orange, and the screen
   draws each parameter in the colour of the knob that controls it. A dimmed colour means the shifted function.
   No labels are needed: the colour is the label.
2. **Colour kept for meaning.** On the OP-1 field the encoder colours were muted, and colour was removed from
   every key legend except Record and Mic. Colour is rare, so it carries weight.
3. **Graphics instead of parameter lists.** Each synth engine is a different playful drawing on the display.
   Output is shown as a live Lissajous figure. The EP-133 uses a custom "super segment" display instead of a generic LCD.
4. **Lab-instrument typography.** Monospaced labels, lowercase headlines and wordmark, and numbered callouts `((1))`
   to `((6))` on exploded diagrams, plus a "dimensions in mm" drawing and tight spec grids. The page reads like an instrument manual.
5. **Real materials, photographed flat.** Anodised aluminium, rubber pads and machined knobs are shot head-on
   on plain ground. The product photo does the work, and the UI chrome around it stays almost invisible.

## 4. Playdate (Panic)

- https://play.date/ (palette and CSS read from its stylesheet)

What it does: a yellow handheld with a crank and a 1-bit screen. The site treats the screen as a material.

Techniques:
1. **Colours sampled from the physical object.** The site's "black" is `--screen-black: #312f28` and its
   "white" is `--screen-white: #b1afa8`. Those are the real tones of the reflective Memory LCD, not `#000`/`#fff`.
   The brand yellow is `#ffc833`.
2. **The native medium's texture is kept.** Screen captures use `image-rendering: pixelated` so the 400×240
   1-bit pixels stay crisp instead of being smoothed.
3. **Graphic hard shadows, not blur.** Cards use offset solid shadows (`.6rem .6rem 0 #012a99`) that read as
   print rather than as a soft glow.
4. **One signature physical gesture.** The crank is the whole personality ("Is it a gimmick? Nah.").
   Games, the 3D viewer and the copy all point back to it.
5. **Short, declarative copy.** Headers like "The Crank." and "The Design." end in full stops, and the jokes are self-aware.

## Common threads

- **One metaphor, applied everywhere.** Pen on paper (Wat), an etched camera (Halide), lab instruments (TE),
  a reflective LCD (Playdate). Every detail, down to scrollbars and glyphs, follows it.
- **Colour is a signal, not decoration.** Each colour has one meaning, and most of the surface is neutral.
- **Motion and visuals explain what is happening.** Wat draws, Halide's loupe appears under your finger, TE's
  graphics are the parameters.
- **Real-object values.** Colours, radii and type come from a physical thing, not from a default palette.

## Applicable to Darkroom

Ranked by impact on the "wow" reaction, most impactful first.

1. **One signature motion, "the print develops".** When a look lands, the print starts as blank paper
   (white with a faint red safelight wash), and the image comes up over ~900 ms through a brightness and contrast
   ramp. The rack knobs then sweep from their old to new values, staggered ~40 ms apart. Where: the print in the studio
   view and the knob views in the rack. Use it for every apply and nothing else.
2. **Machined materials on knobs and scopes.** Knob: a knurled edge (`repeating-conic-gradient`, 2° ribs),
   a hairline top highlight (`inset 0 1px 0 rgba(255,255,255,.12)`), and a layered drop
   (`0 1px 1px` plus `0 6px 14px` in warm `--shade`). Scope screens: an inset bezel, a faint glass sheen gradient, and traces
   in a warm phosphor colour instead of pure white. Where: `.knob-dial` and the scope panels in the rack.
3. **Detents and a loupe while dragging (Halide).** Knobs click to each tick mark: the tick under the pointer
   lights in the accent colour and the dial nudges 1 px. While a tone or colour control is held, show a magnified
   crop of the print or an enlarged scope, and hide it on release. Where: knob, slider and curve drag handlers in the rack.
4. **A strict accent rule.** Safelight red `#cf3a24` means "live or active" only: the current frame, the control being
   dragged, a streaming model. Remove it from static labels ("Adjust", the "6A Look" caption, the model-calls badge
   chrome). Where: global CSS tokens and the studio header, prompt bar and caption.
5. **A hero number plus etched labels.** In the rack header, show the single most important change of the look
   very large (for example "+0.50 EV" or "warmer +47" at ~56 px in the display face, with a short marker underline), like
   Wat's "41.2 GB". Set all control labels and values in small mono, tracked like camera engraving. Where: the rack
   header and the control label rows.
6. **Roll's moods tied to real states (Wat's duck).** Idle bob and blink. The reel spins while the model streams. A hop with
   squash when a look applies. A shake when a request fails. Roll also rides the film strip above the
   current frame. Where: the mascot component, the studio status handling and the film strip.
7. **Real film-edge details on the strip and print.** Frame numbers (`1`, `1A`, `2` …) and a small edge-print text in
   orange-amber along the strip's sprocket rail. A grease-pencil circle (rough SVG stroke, drawn in) marks the selected
   frame instead of a plain red border. Where: the film-strip history and the print's white border caption.
8. **Colour-link each control to its evidence (OP-1).** Give each rack section one muted channel colour. The knob's value arc,
   its trace in the scope and its pin on the photo share that colour, and hovering a control brightens its trace. Where: the rack
   section headers, the knob arc stroke and the scope trace colours.
