import type { BrowserForecasts, BrowserSeries, WeatherNeeds } from "./types";

/**
 * Downloads the forecasts the API asked for, from the user's browser (ADR-024).
 *
 * Open-Meteo's free tier limits each internet address. Free cloud hosts share one address between
 * many apps, which use up the allowance, so the browser downloads with the user's own address.
 * The request and the parsing mirror backend/providers/open_meteo.py exactly: same variables and
 * units, rain + showers summed, missing values kept as null (they become Unknown, never Low).
 */

const HOURLY_VARS = "wind_speed_10m,wind_gusts_10m,rain,showers,snowfall";
const FORECAST_DAYS = 8;
const CHUNK_SIZE = 100; // locations per request (multi-location)
const MAX_PARALLEL = 4;
const CACHE_TTL_MS = 30 * 60_000; // as the server's forecast cache
const RETRY_DELAY_MS = 1_500;
const HOUR_S = 3600;

/** One location's full 8-day series, as downloaded. */
export interface FullSeries {
  startUnix: number;
  wind: (number | null)[];
  gust: (number | null)[];
  rain: (number | null)[];
  snow: (number | null)[];
}

interface OpenMeteoLocation {
  hourly?: Record<string, (number | null)[] | undefined> & { time?: number[] };
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Mirrors `parse_location` in backend/providers/open_meteo.py. */
export function parseLocation(item: OpenMeteoLocation): FullSeries | null {
  const h = item.hourly;
  const times = h?.time;
  if (!h || !times?.length) return null;
  const col = (name: string) => {
    const values = h[name];
    return times.map((_, i) => num(values?.[i]));
  };
  const rain = col("rain");
  const showers = col("showers");
  return {
    startUnix: times[0],
    wind: col("wind_speed_10m"),
    gust: col("wind_gusts_10m"),
    rain: rain.map((r, i) => (r === null && showers[i] === null ? null : (r ?? 0) + (showers[i] ?? 0))),
    snow: col("snowfall"),
  };
}

/** Cut a full series to the hours the API needs: from `startUnix`, at most `hours` values. */
export function windowSeries(lat: number, lon: number, s: FullSeries, startUnix: number, hours: number): BrowserSeries {
  const from = Math.max(0, Math.floor((startUnix - s.startUnix) / HOUR_S));
  const to = from + hours;
  return {
    lat,
    lon,
    start_unix: s.startUnix + from * HOUR_S,
    wind_mph: s.wind.slice(from, to),
    gust_mph: s.gust.slice(from, to),
    rain_in_hr: s.rain.slice(from, to),
    snow_in_hr: s.snow.slice(from, to),
  };
}

const cache = new Map<string, { series: FullSeries; at: number }>();
const key = (lat: number, lon: number) => `${lat},${lon}`;

/** For tests. */
export function clearForecastCache() {
  cache.clear();
}

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    });
  });
}

async function fetchChunk(
  base: string,
  points: [number, number][],
  signal?: AbortSignal,
): Promise<{ series: (FullSeries | null)[]; requests: number; ok: boolean }> {
  const params = new URLSearchParams({
    latitude: points.map(([lat]) => lat.toFixed(4)).join(","),
    longitude: points.map(([, lon]) => lon.toFixed(4)).join(","),
    hourly: HOURLY_VARS,
    wind_speed_unit: "mph",
    precipitation_unit: "inch",
    timezone: "GMT",
    timeformat: "unixtime",
    forecast_days: String(FORECAST_DAYS),
  });
  let requests = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await sleep(RETRY_DELAY_MS, signal);
    requests++;
    let res: Response;
    try {
      res = await fetch(`${base}/v1/forecast?${params}`, { signal, referrerPolicy: "no-referrer" });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") throw err;
      continue; // network error: retry once
    }
    if (res.status === 429 || res.status >= 500) continue;
    if (!res.ok) break;
    const data = (await res.json()) as OpenMeteoLocation | OpenMeteoLocation[];
    const items = Array.isArray(data) ? data : [data];
    if (items.length !== points.length) break;
    return { series: items.map(parseLocation), requests, ok: true };
  }
  return { series: points.map(() => null), requests, ok: false };
}

/**
 * Download (or reuse, for 30 minutes) every point the API listed and cut each to the needed hours.
 * A failed request only leaves its own points out: the API shows those as Unknown.
 */
export async function downloadForecasts(needs: WeatherNeeds, signal?: AbortSignal): Promise<BrowserForecasts> {
  const t0 = performance.now();
  const now = Date.now();
  const have = new Map<string, FullSeries>();
  const missing: [number, number][] = [];
  for (const [lat, lon] of needs.points) {
    const hit = cache.get(key(lat, lon));
    if (hit && now - hit.at < CACHE_TTL_MS) have.set(key(lat, lon), hit.series);
    else missing.push([lat, lon]);
  }
  const cacheHits = have.size;

  const chunks: [number, number][][] = [];
  for (let i = 0; i < missing.length; i += CHUNK_SIZE) chunks.push(missing.slice(i, i + CHUNK_SIZE));
  let requests = 0;
  let failed = 0;
  let next = 0;
  const worker = async () => {
    while (next < chunks.length) {
      const chunk = chunks[next++];
      const r = await fetchChunk(needs.source_url, chunk, signal);
      requests += r.requests;
      if (!r.ok) failed++;
      chunk.forEach(([lat, lon], i) => {
        const s = r.series[i];
        if (!s) return;
        have.set(key(lat, lon), s);
        cache.set(key(lat, lon), { series: s, at: now });
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, chunks.length) }, worker));

  const series: BrowserSeries[] = [];
  for (const [lat, lon] of needs.points) {
    const s = have.get(key(lat, lon));
    if (s) series.push(windowSeries(lat, lon, s, needs.start_unix, needs.hours));
  }
  return { series, requests, failed, cache_hits: cacheHits, elapsed_ms: Math.round(performance.now() - t0) };
}
