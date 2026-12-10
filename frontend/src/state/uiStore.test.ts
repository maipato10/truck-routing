import { expect, it, vi } from "vitest";
import { createUiStore } from "./uiStore";

it("notifies on change only and resets transient state for a new search", () => {
  const store = createUiStore();
  const listener = vi.fn();
  store.subscribe(listener);
  store.set({ hour: 5, heatmapLayer: "rain", selectedRouteId: "B" });
  store.set({ hour: 5 }); // no-op
  expect(listener).toHaveBeenCalledTimes(1);
  store.resetForSearch("A");
  expect(store.get()).toMatchObject({ hour: 0, selectedRouteId: "A", focusedCheckpoint: null, heatmapLayer: "rain" });
});

it("unsubscribes", () => {
  const store = createUiStore();
  const listener = vi.fn();
  const off = store.subscribe(listener);
  off();
  store.set({ hour: 1 });
  expect(listener).not.toHaveBeenCalled();
});
