"use client";

// What rack components may ask of the studio: push the evaluated recipe, read live stats, drive the before/after
// wipe, report finished gestures (for undo), and know whether to animate in or spotlight.

import { createContext, useContext, useSyncExternalStore } from "react";
import type { ImageStats } from "@/engine/stats";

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
};

export const HostContext = createContext<Host>(noop);
export const useHost = () => useContext(HostContext);

export function useStats(): ImageStats | null {
  const host = useHost();
  return useSyncExternalStore(host.subscribeStats, host.stats, () => null);
}
