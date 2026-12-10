import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useDebouncedValue } from "./useDebouncedValue";

it("emits only the last value after the delay and clears its timer", () => {
  vi.useFakeTimers();
  const { result, rerender, unmount } = renderHook(({ v }) => useDebouncedValue(v, 250), { initialProps: { v: "c" } });
  rerender({ v: "ch" });
  rerender({ v: "chi" });
  expect(result.current).toBe("c");
  act(() => vi.advanceTimersByTime(250));
  expect(result.current).toBe("chi");
  unmount();
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
});
