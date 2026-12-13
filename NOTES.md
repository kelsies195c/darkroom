# NOTES

Decisions made while building, and why. Things that could not be done are at the bottom.

## Field check (13 Dec 2026)
- burnthechat.com leaderboard (all 133 entries, paginated): no photo-editing or colour-grading entry. The closest are
  a Blender renderer, a social app with photo cropping and a sketch-to-3D tool. None edit photos.

## Engine
- One generated fragment shader per recipe *shape* (the list of enabled op names), cached. Dragging a control only
  changes uniforms, so it never recompiles. Toggling an op on/off compiles a new shape once.
- Ops are applied in sRGB (display) space, except exposure and white balance, which work in linear light.
- Spatial ops (clarity, sharpen, halation, bloom, background blur) read blurred neighbours. The blur levels are
  computed once per photo on a low-res copy (long edge 384, sigma 1.2% and 4.5% of it), so the look is
  resolution-independent and export can tile without seams. To keep recipe order meaningful, each spatial op runs
  its blurred sample through the colour ops that come before it in the stack (`pre_i` in the shader).
- Crop is geometry: the last enabled crop op decides the frame, wherever it sits in the stack.
- Grain uses an integer hash (uint math in GLSL, Math.imul in JS) so GPU and CPU agree exactly.
- The 3D LUTs are generated in code from small colour functions (33^3), sampled with manual trilinear texelFetch so
  GPU and CPU match.
- Export renders on an OffscreenCanvas WebGL2 context in 2048 px tiles. Photos over the GPU texture limit are scaled
  to the limit (reported in the export toast). The exported file has no EXIF at all, so no GPS leaves with it.
  "Metadata strip" is read as an optional edge-print strip (look name + settings) under the photo.
- Shader tests run the real engine in headless Chromium with SwiftShader (deterministic), driven from vitest; they are
  skipped when DARKROOM_PLAYWRIGHT (path to a Playwright module) is not set. Tolerance: 3/255 per channel.
  The first run caught a real bug: uploading a curve texture clobbered the blur texture on the active unit.

## OpenUI
- lang-core sends sampled anonymous telemetry from Node (never from the browser). The server sets
  OPENUI_TELEMETRY_DISABLED=1, and so do the scripts.
