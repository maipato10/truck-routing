import type { ApiError, Place, Rules, TripPlan, TripRequest } from "./types";

/**
 * All calls are same-origin (`/api/...`): next.config.ts rewrites them to the Django backend,
 * so the browser never needs CORS and the backend URL stays a server-side setting.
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

export function planTrip(body: TripRequest, signal?: AbortSignal): Promise<TripPlan> {
  return request<TripPlan>("/api/trips/plan", { method: "POST", body: JSON.stringify(body), signal });
}

export function geocode(q: string, signal?: AbortSignal): Promise<Place[]> {
  return request<Place[]>(`/api/geocode?q=${encodeURIComponent(q)}&limit=5`, { method: "GET", signal });
}

export function fetchRules(signal?: AbortSignal): Promise<Rules> {
  return request<Rules>("/api/rules", { method: "GET", signal });
}
