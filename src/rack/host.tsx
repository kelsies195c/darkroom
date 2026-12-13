"use client";

// What rack components may ask of the studio: push the evaluated recipe, read live stats, drive the before/after
// wipe, report finished gestures (for undo), and know whether to animate in or spotlight.

import { createContext, useContext, useSyncExternalStore } from "react";
import type { Img } from "@/engine/cpu";
import type { ImageStats } from "@/engine/stats";
import type { GenManager } from "@/gen/manager";
import type { Target } from "./program";

/** one $state, read and written from outside its control */
export type Field = { get(): unknown; set(v: unknown): void };

export type Host = {
  setRecipe(raw: unknown, title: string): void;
  stats(): ImageStats | null;
  subscribeStats(fn: () => void): () => void;
  setWipe(v: number): void;
  registerWipe(setter: ((v: number) => void) | null): void;
  commit(label: string): void;
  /** state names a follow-up just changed */
  spotlight: Set<string>;
  /** a fresh rack: controls animate in and knobs sweep to their values */
  entering: boolean;
  defaults: Record<string, unknown>;
  nextIndex(): number;
  reducedMotion: boolean;
  /** which recipe parameters each $state moves */
  targets: Record<string, Target[]>;
  /** setters for every $state of the rack (filled by the rack's bridge): drags outside the controls move them */
  fields: Map<string, Field>;
  /** the edited and untouched photo, small (scopes) */
  edited(): Img | null;
  original(): Img | null;
  /** a 1:1 crop of the edited preview around (cx, cy) in 0..1 */
  loupe(cx: number, cy: number, w: number, h: number): Img | null;
  /** first section to ask for a scope kind gets it */
  claimScope(kind: string, id: string): boolean;
  /** the photo's generative layers (content edits) */
  gen: GenManager | null;
  /** paint the area of the gen op at recipe index i on the photo */
  brush(i: number): void;
};

const noop: Host = {
  setRecipe: () => {},
  stats: () => null,
  subscribeStats: () => () => {},
  setWipe: () => {},
  registerWipe: () => {},
  commit: () => {},
  spotlight: new Set(),
  entering: false,
  defaults: {},
  nextIndex: () => 0,
  reducedMotion: false,
  targets: {},
  fields: new Map(),
  edited: () => null,
  original: () => null,
  loupe: () => null,
  claimScope: () => false,
  gen: null,
  brush: () => {},
};

export const HostContext = createContext<Host>(noop);
export const useHost = () => useContext(HostContext);

export function useStats(): ImageStats | null {
  const host = useHost();
  return useSyncExternalStore(host.subscribeStats, host.stats, () => null);
}
