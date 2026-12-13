"use client";

// The browser library: the shared definitions (defs.ts) with their views attached.

import { type ComponentRenderer, createLibrary, defineComponent } from "@openuidev/react-lang";
import { ACTIONS, COMPONENT_DEFS, COMPONENT_GROUPS, type ComponentName, ROOT } from "./defs";
import * as G from "./genViews";
import * as V from "./views";

const VIEWS: Record<ComponentName, ComponentRenderer<any>> = {
  Rack: V.RackView,
  Section: V.SectionView,
  Row: V.RowView,
  Stack: V.StackView,
  Knob: V.KnobView,
  Slider: V.SliderView,
  Curve: V.CurveView,
  ColorWheel: V.ColorWheelView,
  Swatch: V.SwatchView,
  Toggle: V.ToggleView,
  Segmented: V.SegmentedView,
  BeforeAfter: V.BeforeAfterView,
  Histogram: V.HistogramView,
  GenLayer: G.GenLayerView,
  MaskPicker: G.MaskPickerView,
  Variations: G.VariationsView,
  Strength: G.StrengthView,
  QuotaMeter: G.QuotaMeterView,
  ConsentNote: G.ConsentNoteView,
  Text: V.TextView,
  Tag: V.TagView,
  Button: V.ButtonView,
};

export const library = createLibrary({
  components: (Object.keys(COMPONENT_DEFS) as ComponentName[]).map((name) =>
    defineComponent({ name, description: COMPONENT_DEFS[name].description, props: COMPONENT_DEFS[name].props as any, component: VIEWS[name] }),
  ),
  componentGroups: COMPONENT_GROUPS,
  actions: ACTIONS,
  root: ROOT,
});
