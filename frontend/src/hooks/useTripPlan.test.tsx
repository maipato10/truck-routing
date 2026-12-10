import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { TripRequest } from "@/api/types";
import { plan } from "@/test/fixtures";
import { useTripPlan } from "./useTripPlan";

const base: TripRequest = {
  origin: { label: "A", lat: 40, lon: -100 },
  destination: { label: "B", lat: 41, lon: -99 },
  departure_local: "2026-12-10T15:00",
  load_lb: 20000,
  interval_mi: 25,
  hours_of_service: true,
};

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const serverWeather = { fetch_in_browser: false, source_url: "", points: [], start_unix: 0, hours: 0 };

afterEach(() => vi.unstubAllGlobals());

it("aborts the in-flight request when the trip changes and never shows the old plan", async () => {
  const signals: AbortSignal[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit) => {
      // Step 1 of a search: the API downloads the weather itself (as in fixture mode).
      if (url.endsWith("/weather-needs")) return Promise.resolve(new Response(JSON.stringify(serverWeather)));
      signals.push(init.signal as AbortSignal);
      return new Promise((resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        if (signals.length === 2) resolve(new Response(JSON.stringify(plan())));
      });
    }),
  );
  const { result, rerender } = renderHook(({ req }) => useTripPlan(req), {
    wrapper,
    initialProps: { req: base },
  });
  await waitFor(() => expect(signals).toHaveLength(1));
  rerender({ req: { ...base, load_lb: 45000 } });
  await waitFor(() => expect(signals).toHaveLength(2));
  expect(signals[0].aborted).toBe(true);
  await waitFor(() => expect(result.current.data).toBeDefined());
  expect(signals[1].aborted).toBe(false);
});

it("aborts on unmount (navigating away)", async () => {
  let signal: AbortSignal | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn((_url: string, init: RequestInit) => {
      signal = init.signal as AbortSignal;
      return new Promise(() => {});
    }),
  );
  const { unmount } = renderHook(() => useTripPlan(base), { wrapper });
  await waitFor(() => expect(signal).toBeDefined());
  unmount();
  await waitFor(() => expect(signal?.aborted).toBe(true));
});

it("does nothing without a complete request", () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  const { result } = renderHook(() => useTripPlan(null), { wrapper });
  expect(result.current.fetchStatus).toBe("idle");
  expect(fetchMock).not.toHaveBeenCalled();
});
