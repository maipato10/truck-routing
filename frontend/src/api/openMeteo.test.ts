import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearForecastCache, downloadForecasts, parseLocation, windowSeries } from "./openMeteo";
import type { WeatherNeeds } from "./types";

const T0 = 1_765_324_800; // an hour boundary (UTC)

function location(n: number, wind = 5) {
  return {
    hourly: {
      time: Array.from({ length: n }, (_, i) => T0 + i * 3600),
      wind_speed_10m: Array(n).fill(wind),
      wind_gusts_10m: Array(n).fill(wind + 3),
      rain: Array(n).fill(0.1),
      showers: Array(n).fill(0.05),
      snowfall: Array(n).fill(0),
    },
  };
}

const needs = (points: [number, number][], hours = 10): WeatherNeeds => ({
  fetch_in_browser: true,
  source_url: "https://api.open-meteo.com",
  points,
  start_unix: T0 + 2 * 3600,
  hours,
});

beforeEach(() => clearForecastCache());
afterEach(() => vi.unstubAllGlobals());

it("parses like the server: rain + showers summed, a missing value stays null", () => {
  const loc = location(3);
  loc.hourly.rain[1] = null;
  loc.hourly.showers[1] = null;
  loc.hourly.wind_speed_10m[2] = null;
  const s = parseLocation(loc)!;
  expect(s.startUnix).toBe(T0);
  expect(s.rain[0]).toBeCloseTo(0.15);
  expect(s.rain[1]).toBeNull();
  expect(s.wind[2]).toBeNull();
  expect(parseLocation({})).toBeNull();
});

it("cuts the series to the hours the API needs", () => {
  const s = parseLocation(location(48))!;
  const w = windowSeries(40, -100, s, T0 + 5 * 3600, 4);
  expect(w.start_unix).toBe(T0 + 5 * 3600);
  expect(w.wind_mph).toHaveLength(4);
  // Asked to start before the forecast does: start at its first hour instead.
  expect(windowSeries(40, -100, s, T0 - 3600, 4).start_unix).toBe(T0);
});

it("downloads 100 places per request, then reuses them for 30 minutes", async () => {
  const fetchMock = vi.fn((url: string) => {
    const n = new URL(url).searchParams.get("latitude")!.split(",").length;
    return Promise.resolve(new Response(JSON.stringify(Array.from({ length: n }, () => location(48)))));
  });
  vi.stubGlobal("fetch", fetchMock);
  const points = Array.from({ length: 150 }, (_, i): [number, number] => [30 + i * 0.1, -100]);
  const first = await downloadForecasts(needs(points));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(first).toMatchObject({ requests: 2, failed: 0, cache_hits: 0 });
  expect(first.series).toHaveLength(150);
  expect(first.series[0].wind_mph).toHaveLength(10);
  const url = new URL(fetchMock.mock.calls[0][0]);
  expect(url.searchParams.get("wind_speed_unit")).toBe("mph");
  expect(url.searchParams.get("precipitation_unit")).toBe("inch");

  const again = await downloadForecasts(needs(points));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(again).toMatchObject({ requests: 0, cache_hits: 150 });
});

it("retries a rate-limited request once, and leaves out points that still fail", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const fetchMock = vi.fn(() => Promise.resolve(new Response("{}", { status: 429 })));
  vi.stubGlobal("fetch", fetchMock);
  const pending = downloadForecasts(needs([[40, -100]]));
  await vi.runAllTimersAsync();
  const out = await pending;
  vi.useRealTimers();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(out).toMatchObject({ requests: 2, failed: 1, series: [] });
});
