# API

The base path is `/api`. The machine-readable contract is `contracts/openapi.json`, and the interactive docs (Swagger UI) are served by the
backend itself at `<backend>/api/docs`, for example `http://localhost:8000/api/docs`. They are not served through the
frontend proxy, because their assets live under the backend's `/static/`. The frontend's TypeScript types are generated from the same file
(`npm run gen:api`), and CI fails if either drifts.

All errors use one shape: `{"code": "<machine code>", "message": "<human sentence>"}`.

## `GET /api/health`

`200 {"status": "ok"}`. Used by platform health checks, which are exempt from the HTTPS redirect.

## `GET /api/rules`

Returns the risk model exactly as the code applies it:
- the band tables, each with its boundaries and inclusivity;
- the load rules and the gust factor;
- the ranking criteria with their tolerances.

The `/methodology` page is rendered from this response.

## `GET /api/geocode?q=<text>&limit=5`

| Param | Rules |
|---|---|
| `q` | 2–120 characters |
| `limit` | 1–10, default 5 |

`200 [{"label": "Chicago, Illinois", "lat": 41.8755, "lon": -87.6244}, …]`

Results are limited to the US. Partial words match cities first, so "Dall" gives Dallas, TX. Text with a digit also
matches street addresses. If the city search finds nothing, every kind of place is searched.

Results are cached for 24 h per normalised query, and requests are throttled at 120/min per IP.
`502 geocoder_unavailable` is returned if Photon is down.

## `POST /api/trips/weather-needs`

Step 1 of a search when the browser downloads the weather (ADR-024). It takes the same body as `/api/trips/plan`,
plans the routes, and lists the forecast points and hours. Throttled at 30/min per IP.

```json
{ "fetch_in_browser": true, "source_url": "https://api.open-meteo.com",
  "points": [[32.8, -96.8], [33.1, -97.1]], "start_unix": 1765400400, "hours": 125 }
```

With `fetch_in_browser: false` (fixture weather, an API key, or `WEATHER_FETCH=server`), skip the download and call
`/api/trips/plan` without `forecasts`: the server downloads the weather itself.

## `POST /api/trips/plan`

Throttled at 30/min per IP.

### Request

```json
{
  "origin":      { "label": "Chicago, IL", "lat": 41.8781, "lon": -87.6298 },
  "destination": { "label": "Denver, CO",  "lat": 39.7392, "lon": -104.9903 },
  "departure_local": "2026-12-10T08:00",
  "load_lb": 45000,
  "interval_mi": 25,
  "hours_of_service": true
}
```

| Field | Rules |
|---|---|
| `departure_local` | Wall-clock time at the **origin**, with no offset. The server resolves the origin's timezone from its coordinates. It must be no more than 1 h in the past and no more than 5 days ahead. |
| `load_lb` | Cargo weight, 0–80,000. Routing adds a 35,000 lb tare. |
| `interval_mi` | `10`, `25` or `50`. Default 25. |
| `hours_of_service` | Default `false` (the box starts unticked). When `true`, it models the FMCSA 30-minute break and 10-hour rest (ADR-011). |
| `forecasts` | Optional. The browser's download for the points from `/api/trips/weather-needs`: `series` (one per point: `lat`, `lon`, `start_unix`, and hourly `wind_mph`, `gust_mph`, `rain_in_hr` (rain + showers), `snow_in_hr`; at most 1,000 points × 192 hours), plus `requests`, `failed`, `cache_hits` and `elapsed_ms` for the budget report. Without it, the server downloads. Never cached on the server. |

### Response `200` (abridged, from fixture mode)

```jsonc
{
  "origin_timezone": "America/Chicago",
  "departure_utc": "2026-12-10T14:00:00Z",
  "departure_local": "2026-12-10T08:00:00-06:00",
  "routes": [                                   // 1–3 routes, ordered A, B, C as returned; `rank` gives the ranking
    {
      "id": "A", "label": "I-80 W", "provider": "valhalla",   // or "osrm" / "fixture"
      "geometry": "<encoded polyline, precision 5, simplified to 25 m>",
      "bbox": [-104.99, 39.74, -87.63, 41.88],
      "distance_mi": 919.8, "driving_s": 56306, "duration_s": 94106, "rest_stops": 1,
      "arrival_utc": "2026-12-11T16:08:26Z", "arrival_local": "2026-12-11T09:08:26-07:00",
      "status": "unsafe",                       // clear | caution | unsafe | unavailable
      "miles": { "low": 682.3, "moderate": 37.5, "high": 0, "severe": 75, "no_travel": 125, "unknown": 0 },
      "average_risk": 0.829,                    // mile-weighted 0–4, known checkpoints only
      "ranking_average_risk": 0.829,            // Unknown counted as High (ADR-014)
      "rank": 2,
      "warnings": ["No Travel conditions at mi 37–162", "Load weight escalated risk at 8 checkpoint(s)"],
      "checkpoints": [
        {
          "index": 12, "distance_mi": 300.0, "stretch_mi": 25.0, "lat": 41.173, "lon": -93.352,
          "eta_utc": "2026-12-10T19:09:48Z", "eta_local": "2026-12-10T13:09:48-06:00", "timezone": "America/Chicago",
          "level": "low",                       // low | moderate | high | severe | no_travel | unknown
          "at_least": null,                     // known lower bound when level is unknown
          "by_condition": { "wind": "low", "rain": "low", "snow": "low" },
          "conditions": { "wind_mph": 14.0, "gust_mph": 18.9, "effective_wind_mph": 14.0, "rain_in_hr": 0.0, "snow_in_hr": 0.021 },
          "reasons": [],                        // e.g. "Wind 38 mph with 45,000 lb load > 40,000 lb → Severe"
          "load_rule_applied": false,
          "forecast_status": "ok"               // ok | beyond_horizon | unavailable
        }
      ]
    }
  ],
  "recommendation": {
    "route_id": "B",
    "decided_by": "no_travel_miles",            // no_travel_miles | severe_miles | high_miles | average_risk | travel_time | tie
    "status": "unsafe",
    "all_unsafe": true,
    "eliminations": [ { "route_id": "A", "criterion": "no_travel_miles", "value": 125.0, "best_value": 50.0 } ],
    "departure_suggestion": {                    // present when all_unsafe and a delay ≤ 48 h clears a route
      "delay_hours": 13, "departure_local": "2026-12-10T21:00:00-06:00", "route_id": "A", "status": "clear",
      "miles": { "low": 857.3, "moderate": 62.5, "high": 0, "severe": 0, "no_travel": 0, "unknown": 0 }
    },
    "searched_delay_hours": 48
  },
  "heatmap": {
    "start_utc": "2026-12-10T14:00:00Z", "hours": 48, "cell_deg": 0.6,
    "cells": [[36.0, -96.6], "…"],              // [lat, lon] cell centres
    "combined": [[0, 0, 1, 2, "… 49 values"], "…"],   // [cell][hour] level 0–4, null = unknown; includes load rules
    "wind": "…", "rain": "…", "snow": "…",      // same shape, weather only
    "wind_mph": "…", "rain_in_hr": "…", "snow_in_hr": "…"  // raw values for tooltips
  },
  "meta": {
    "timings_ms": { "routing": 1264.8, "weather": 1222.2, "compute": 30.4, "total": 2517.3 },
    "weather_lattice_deg": 0.1,
    "external_calls": {
      "total": 3, "failed": 0, "by_provider": { "valhalla": 1, "open-meteo": 2 },
      "weather_locations_requested": 146, "weather_points_before_dedup": 163, "weather_points_after_dedup": 146,
      "weather_cache_hits": 0, "routes_from_cache": false
    },
    "routing_provider": "valhalla", "weather_provider": "open-meteo",
    "warnings": [], "generated_at": "2026-12-10T13:58:02Z"
  }
}
```

### Errors

| Status | `code` | When |
|---|---|---|
| 422 | `same_place` | Origin and destination are less than 1 km apart |
| 422 | `departure_in_past` | Departure is more than 1 h ago |
| 422 | `departure_too_far` | Departure is more than 5 days ahead |
| 422 | Ninja's validation error shape | Schema violation (for example `interval_mi: 30` or `load_lb: -1`) |
| 404 | `no_route` | No road connection (for example across an ocean) |
| 502 | `routing_unavailable` | Every routing provider failed |
| 429 | `http_error` | Throttle exceeded |

A **weather** failure is not an error. The affected checkpoints come back `unknown`, a `meta.warnings` entry explains
it, and every route reports `unknown` miles (ADR-021).
