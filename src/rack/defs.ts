// The Darkroom component library as data: small, generic controls the model composes into one rack per look.
// Shared by the server (system prompt) and the browser (renderer), so the prompt and the views never disagree.
// Views are attached in library.tsx.

import { action, defineAction, markReactive } from "@openuidev/lang-core";
import { z } from "zod";

// lang-core's markReactive, as react-lang's reactive() does (importing react-lang on the server breaks the route)
const reactive = <T extends z.ZodType>(schema: T): T => {
  markReactive(schema);
  return schema;
};
const nodes = z.array(z.any());
const wheel = z.object({ h: z.number(), s: z.number(), l: z.number().optional() });
const points = z.array(z.array(z.number()));

export const COMPONENT_DEFS = {
  Rack: {
    description:
      "The whole rack (root). title: 1-4 words naming the look. note: one short line on what the edit does to THIS photo. recipe: the ordered op list statement. children: the Sections.",
    props: z.object({ title: z.string(), note: z.any(), recipe: z.any(), children: nodes }),
  },
  Section: {
    description: "A titled group of controls, e.g. Section(\"Film\", [row]). Titles 1-2 words.",
    props: z.object({ title: z.string(), children: nodes, hint: z.any().optional() }),
  },
  Row: {
    description: "Controls side by side (wraps on narrow screens). Put 2-4 Knobs in a Row.",
    props: z.object({ children: nodes }),
  },
  Stack: {
    description: "Controls stacked vertically.",
    props: z.object({ children: nodes }),
  },
  Knob: {
    description:
      "A machined rotary knob for one number $state. Best for character amounts (Grain, Halation, Fade, Glow). size \"lg\" for the 1-2 hero controls of the look.",
    props: z.object({
      label: z.string(),
      value: reactive(z.number()),
      min: z.number(),
      max: z.number(),
      step: z.number().optional(),
      unit: z.string().optional(),
      size: z.enum(["sm", "md", "lg"]).optional(),
    }),
  },
  Slider: {
    description:
      "A horizontal fader for one number $state. Best for corrections (Exposure, Temperature, Shadows). track paints the groove: \"temp\" blue→amber, \"tint\" green→magenta, \"hue\" a rainbow, \"mono\" black→white.",
    props: z.object({
      label: z.string(),
      value: reactive(z.number()),
      min: z.number(),
      max: z.number(),
      step: z.number().optional(),
      unit: z.string().optional(),
      track: z.enum(["plain", "temp", "tint", "hue", "mono"]).optional(),
    }),
  },
  Curve: {
    description:
      "A draggable tone curve bound to a points $state ([[x, y], ...] in 0..1, 3-5 points). channel colours it: \"rgb\" (master), \"r\", \"g\", \"b\".",
    props: z.object({ label: z.string(), value: reactive(points), channel: z.enum(["rgb", "r", "g", "b"]).optional() }),
  },
  ColorWheel: {
    description:
      "A colour wheel bound to a wheel $state {h: 0-360, s: 0-1, l: -1..1}. Drag the puck for hue and strength; the ring sets l when lum is true. Use for split toning and lift/gamma/gain.",
    props: z.object({ label: z.string(), value: reactive(wheel), lum: z.boolean().optional() }),
  },
  Swatch: {
    description: "A row of colour chips bound to a hex string $state, e.g. the leak or halation colour. options: 3-6 hex colours.",
    props: z.object({ label: z.string(), value: reactive(z.string()), options: z.array(z.string()) }),
  },
  Toggle: {
    description: "An on/off switch bound to a boolean $state. Bind it to an op's on field to switch a whole effect.",
    props: z.object({ label: z.string(), value: reactive(z.boolean()) }),
  },
  Segmented: {
    description: "Pick one of a few string options, bound to a string $state (e.g. aspect, LUT look, blur shape).",
    props: z.object({ label: z.string(), value: reactive(z.string()), options: z.array(z.string()) }),
  },
  BeforeAfter: {
    description:
      "The before/after wipe over the photo, bound to a number $state 0..1 (0 = all after). Drag it on the photo or here. Start it at 0.",
    props: z.object({ value: reactive(z.number()), label: z.string().optional() }),
  },
  Histogram: {
    description: "The live histogram of the edited photo. mode \"rgb\" (default) or \"luma\".",
    props: z.object({ mode: z.enum(["rgb", "luma"]).optional() }),
  },
  GenLayer: {
    description:
      "The card of one gen op (a content edit): its result, where it ran (on the device, or the image model), and Reroll. value: the gen op's seed $state (Reroll moves it). prompt: the fill's prompt $state, editable here (omit for remove).",
    props: z.object({ label: z.string(), value: reactive(z.number()), prompt: reactive(z.string()).optional() }),
  },
  MaskPicker: {
    description:
      "What a gen op edits: chips for each area found for the mask word (\"person ×3\" gives three chips), and a brush to paint the area by hand. value: the gen op's mask $state.",
    props: z.object({ label: z.string(), value: reactive(z.string()) }),
  },
  Variations: {
    description: "Up to 4 versions of a fill side by side; picking one sets the seed. value: the fill's seed $state. Each extra version is one more image-model edit.",
    props: z.object({ label: z.string(), value: reactive(z.number()), count: z.number().optional() }),
  },
  Strength: {
    description: "How much of a gen op shows, original ↔ edit. value: the gen op's strength $state (0..1, start at 1).",
    props: z.object({ label: z.string(), value: reactive(z.number()) }),
  },
  QuotaMeter: {
    description: "How many image-model edits are left today. Put it in the rack whenever there is a fill.",
    props: z.object({}),
  },
  ConsentNote: {
    description: "Says where the content edits run: on the device (remove) or sent to the image model (fill), with the one-time OK for sending a crop.",
    props: z.object({}),
  },
  Text: {
    description: "One short line. tone muted for hints.",
    props: z.object({ content: z.any(), tone: z.enum(["body", "muted", "accent"]).optional() }),
  },
  Tag: {
    description: "A small label pill (e.g. the film stock you're imitating).",
    props: z.object({ label: z.any(), tone: z.enum(["default", "accent", "muted"]).optional() }),
  },
  Button: {
    description: "Runs an action: @Run(mutation), @Reset($a, $b) to restore starting values, or Action([...]).",
    props: z.object({ label: z.string(), action: action(), variant: z.enum(["primary", "secondary", "ghost"]).optional() }),
  },
} as const;

export type ComponentName = keyof typeof COMPONENT_DEFS;

export const ACTIONS: ReturnType<typeof defineAction>[] = [];

export const COMPONENT_GROUPS = [
  { name: "Layout", components: ["Rack", "Section", "Row", "Stack"] },
  { name: "Controls (bound to $state)", components: ["Knob", "Slider", "Curve", "ColorWheel", "Swatch", "Toggle", "Segmented", "BeforeAfter"] },
  { name: "Content edits (for gen ops)", components: ["GenLayer", "MaskPicker", "Variations", "Strength", "QuotaMeter", "ConsentNote"] },
  { name: "Readouts", components: ["Histogram", "Text", "Tag", "Button"] },
];

export const ROOT = "Rack";
