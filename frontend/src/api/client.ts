import { downloadForecasts } from "./openMeteo";
import { searchPlaces } from "./photon";
import type { ApiError, Place, Rules, TripPlan, TripRequest, WeatherNeeds } from "./types";

/**
 * API calls are same-origin (`/api/...`): next.config.ts rewrites them to the Django backend,
 * so the browser never needs CORS and the backend URL stays a server-side setting. The weather
 * and place downloads go straight to Open-Meteo and Photon, which allow browsers (ADR-024).
 */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

async function request<T>(path: string, init: RequestInit & { signal?: AbortSignal }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: { "Content-Type": "application/json", ...init.headers },
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiRequestError(0, "network", "Cannot reach the routing service. Check your connection.");
  }
  if (!res.ok) {
    let body: Partial<ApiError> & { detail?: unknown } = {};
    try {
      body = (await res.json()) as typeof body;
    } catch {
      /* non-JSON error body: fall through to a generic message */
    }
    const message =
      body.message ?? (res.status === 422 ? "Some trip details are invalid." : `Request failed (${res.status}).`);
    throw new ApiRequestError(res.status, body.code ?? "http_error", message);
  }
  return (await res.json()) as T;
}

/**
 * One search. When the API says so (free Open-Meteo, ADR-024), it takes two steps: the API lists
 * the forecast points it needs, the browser downloads them, then the API plans with them.
 * Otherwise (fixture or keyed weather) the API downloads the weather itself in one step.
 */
export async function planTrip(body: TripRequest, signal?: AbortSignal): Promise<TripPlan> {
  const post = <T>(path: string, payload: TripRequest) =>
    request<T>(path, { method: "POST", body: JSON.stringify(payload), signal });
  const needs = await post<WeatherNeeds>("/api/trips/weather-needs", body);
  if (!needs.fetch_in_browser) return post<TripPlan>("/api/trips/plan", body);
  const forecasts = await downloadForecasts(needs, signal);
  return post<TripPlan>("/api/trips/plan", { ...body, forecasts });
}

/**
 * Place suggestions. In the browser by default (ADR-024: Photon refuses shared cloud addresses);
 * NEXT_PUBLIC_PLACE_SEARCH=api sends them through the API instead (offline demo and e2e tests,
 * whose fixture places only the API knows).
 */
export function geocode(q: string, signal?: AbortSignal): Promise<Place[]> {
  if (process.env.NEXT_PUBLIC_PLACE_SEARCH !== "api") return searchPlaces(q, 5, signal);
  return request<Place[]>(`/api/geocode?q=${encodeURIComponent(q)}&limit=5`, { method: "GET", signal });
}

export function fetchRules(signal?: AbortSignal): Promise<Rules> {
  return request<Rules>("/api/rules", { method: "GET", signal });
}
