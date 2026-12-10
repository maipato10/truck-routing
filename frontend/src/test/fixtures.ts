import type { Checkpoint, Route, TripPlan } from "@/api/types";

export function checkpoint(overrides: Partial<Checkpoint> = {}): Checkpoint {
  return {
    index: 0,
    distance_mi: 0,
    stretch_mi: 5,
    lat: 40,
    lon: -100,
    eta_utc: "2026-01-01T12:00:00Z",
    eta_local: "2026-01-01T06:00:00-06:00",
    timezone: "America/Chicago",
    level: "low",
    at_least: null,
    by_condition: { wind: "low", rain: "low", snow: "low" },
    conditions: { wind_mph: 5, gust_mph: 8, effective_wind_mph: 5.5, rain_in_hr: 0, snow_in_hr: 0 },
    reasons: [],
    load_rule_applied: false,
    forecast_status: "ok",
    ...overrides,
  };
}

export function route(id: string, overrides: Partial<Route> = {}): Route {
  return {
    id,
    label: `I-${id}`,
    provider: "fixture",
    geometry: "_p~iF~ps|U_ulLnnqC",
    bbox: [-101, 39, -99, 41],
    distance_mi: 100,
    driving_s: 7200,
    duration_s: 7200,
    rest_stops: 0,
    arrival_utc: "2026-01-01T14:00:00Z",
    arrival_local: "2026-01-01T08:00:00-06:00",
    status: "clear",
    miles: { low: 100, moderate: 0, high: 0, severe: 0, no_travel: 0, unknown: 0 },
    average_risk: 0,
    ranking_average_risk: 0,
    rank: 1,
    checkpoints: [checkpoint()],
    warnings: [],
    ...overrides,
  };
}

export function plan(overrides: Partial<TripPlan> = {}): TripPlan {
  return {
    origin: { label: "A", lat: 40, lon: -100 },
    destination: { label: "B", lat: 41, lon: -99 },
    origin_timezone: "America/Chicago",
    departure_utc: "2026-01-01T12:00:00Z",
    departure_local: "2026-01-01T06:00:00-06:00",
    load_lb: 20000,
    interval_mi: 25,
    hours_of_service: true,
    routes: [route("A"), route("B", { rank: 2, duration_s: 9000 })],
    recommendation: {
      route_id: "A",
      decided_by: "travel_time",
      status: "clear",
      all_unsafe: false,
      eliminations: [{ route_id: "B", criterion: "travel_time", value: 9000, best_value: 7200 }],
      departure_suggestion: null,
      searched_delay_hours: 0,
    },
    heatmap: {
      start_utc: "2026-01-01T12:00:00Z",
      hours: 2,
      cell_deg: 0.2,
      cells: [
        [40, -100],
        [40.2, -100],
      ],
      combined: [
        [0, 1, 3],
        [null, 2, 4],
      ],
      wind: [
        [0, 1, 1],
        [null, 2, 2],
      ],
      rain: [
        [0, 0, 3],
        [null, 0, 4],
      ],
      snow: [
        [0, 0, 0],
        [null, 0, 0],
      ],
      wind_mph: [
        [5, 30, 30],
        [null, 40, 40],
      ],
      rain_in_hr: [
        [0, 0, 0.6],
        [null, 0, 1.2],
      ],
      snow_in_hr: [
        [0, 0, 0],
        [null, 0, 0],
      ],
    },
    meta: {
      timings_ms: { total: 100 },
      weather_lattice_deg: 0.1,
      weather_downloaded_by: "server",
      external_calls: {
        total: 2,
        failed: 0,
        by_provider: { fixture: 2 },
        weather_locations_requested: 10,
        weather_points_before_dedup: 12,
        weather_points_after_dedup: 10,
        weather_cache_hits: 0,
        routes_from_cache: false,
      },
      routing_provider: "fixture",
      weather_provider: "fixture",
      warnings: [],
      generated_at: "2026-01-01T12:00:00Z",
    },
    ...overrides,
  };
}
