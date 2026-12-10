"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import type { HeatmapLayer } from "@/lib/heatmap";

/**
 * Transient UI state shared by the map, slider and panels. A tiny external store with selector
 * subscriptions: dragging the slider re-renders only the components that read `hour`, and the map
 * subscribes imperatively without re-rendering at all.
 */
export interface UiState {
  selectedRouteId: string | null;
  hour: number;
  heatmapLayer: HeatmapLayer;
  heatmapVisible: boolean;
  focusedCheckpoint: { routeId: string; index: number } | null;
}

export const INITIAL_UI: UiState = {
  selectedRouteId: null,
  hour: 0,
  heatmapLayer: "combined",
  heatmapVisible: true,
  focusedCheckpoint: null,
};

export interface UiStore {
  get: () => UiState;
  set: (patch: Partial<UiState>) => void;
  /** Back to defaults for a new search, keeping the user's heatmap layer preferences. */
  resetForSearch: (selectedRouteId: string | null) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createUiStore(initial: UiState = INITIAL_UI): UiStore {
  let state = initial;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());
  return {
    get: () => state,
    set: (patch) => {
      const next = { ...state, ...patch };
      if ((Object.keys(patch) as (keyof UiState)[]).every((k) => next[k] === state[k])) return;
      state = next;
      emit();
    },
    resetForSearch: (selectedRouteId) => {
      state = {
        ...INITIAL_UI,
        heatmapLayer: state.heatmapLayer,
        heatmapVisible: state.heatmapVisible,
        selectedRouteId,
      };
      emit();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const UiStoreContext = createContext<UiStore | null>(null);

export function useUiStoreApi(): UiStore {
  const store = useContext(UiStoreContext);
  if (!store) throw new Error("UiStoreContext missing");
  return store;
}

/** Subscribe to a slice. Selectors must return primitives or stable references. */
export function useUi<T>(selector: (s: UiState) => T): T {
  const store = useUiStoreApi();
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.get()),
    () => selector(INITIAL_UI),
  );
}
