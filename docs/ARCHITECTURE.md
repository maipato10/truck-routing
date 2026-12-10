# Architecture

## Overview

```
┌──────────────────────── Browser ────────────────────────┐
│ Next.js (React 19, App Router)                          │
│  URL params ──► useTripPlan (TanStack Query, abortable) │
│  UI store (useSyncExternalStore) ──► TripMap (MapLibre) │
└───────────────┬─────────────────────────────────────────┘
                │ same-origin /api/*  (Vercel rewrite → BACKEND_URL)
┌───────────────▼──────── Django + Ninja ─────────────────┐
│ api/       views (validate → service → present), schemas│
│ services/  trip_planner, routes, forecasts, validation  │
│ domain/    pure algorithms (risk, sampling, eta, …)     │
│ providers/ valhalla, osrm, open_meteo, photon, fixtures │
└──────┬───────────────┬───────────────┬──────────────────┘
       ▼               ▼               ▼
   Valhalla/OSRM    Open-Meteo       Photon         + Django cache (locmem / Redis)
```

**Layering rule:** `api → services → domain`, and `services → providers`. The domain layer imports nothing from Django
or httpx. Providers return domain types (`ProviderRoute`, `HourlySeries`, `Place`) and raise one error type,
`ProviderError(kind)`.

## Request flow: `POST /api/trips/plan`

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser (TanStack Query)
    participant N as Next.js (Vercel rewrite)
    participant V as api/views.plan
    participant T as services/trip_planner
    participant R as services/routes
    participant F as services/forecasts
    participant C as Django cache
    participant P as Providers

    B->>N: POST /api/trips/plan (AbortSignal)
    N->>V: proxy
    V->>V: Pydantic schema + validate_trip (422 on bad input)
    V->>T: plan_trip(request, call_log)
    T->>R: plan_routes(origin, dest, truck)
    R->>C: get(route key: chain + endpoints + weight class)
    alt cache miss
        R->>P: Valhalla truck (alternates) → OSRM fallback
        R->>P: via-point routes if < 3 distinct
        R->>C: set (6 h)
    end
    T->>T: sample checkpoints, ETA + HOS per route (domain)
    T->>T: corridor grid (≤ 220 cells), lattice snap, dedupe locations
    T->>F: fetch_forecasts(unique locations)
    F->>C: get_many (30 min TTL)
    F->>P: Open-Meteo, 100 locations/request, ≤ 4 parallel (misses only)
    T->>T: match ETA hours → assess → summarize → rank → clearing-delay search
    T->>T: heatmap matrices 49 h × cells × 4 layers
    T-->>V: TripPlan (+ timings, warnings)
    V-->>B: TripPlanOut JSON (gzip) + meta.external_calls
    B->>B: map setData once, cards, banner, table
    Note over B: slider: store → rAF → setFeatureState only (no network)
```

**Where the weather is downloaded (ADR-024).** With free Open-Meteo, the browser downloads the forecasts, because free
cloud hosts share an address whose allowance other apps use up. The search is then: `POST /api/trips/weather-needs`
(steps 1–7 above, returning the points and hours), the browser downloads them from Open-Meteo (100 places a request,
≤ 4 parallel, 30-min browser cache), then `POST /api/trips/plan` with `forecasts`, which skips step 8's download. Place
suggestions go from the browser to Photon directly. Fixture weather, and Open-Meteo with an API key, stay on the server.

If the request key changes while a request is in flight (a new search, Back/Forward), TanStack Query aborts the fetch.
The rewrite proxy drops the upstream connection, and the stale response never reaches the UI. The e2e test
"changing inputs mid-request" covers this.

## Folder structure

```
backend/
  config/          settings (env-driven), urls, wsgi
  domain/          pure, typed, unit + property tested
    units.py geo.py risk.py sampling.py eta.py forecast_match.py
    similarity.py corridor.py recommendation.py
  providers/       one module per external API + fixtures; base.py = Protocols & errors; http.py = pooled client, retry, call log
  services/        registry (provider selection), routes, forecasts, trip_planner, validation
  api/             views (thin), schemas (OpenAPI), presenters (domain → schema), management commands
  tests/           domain/ services/ api/ providers/ (respx-mocked parsers) + fakes.py
  scripts/         latency.py (measurement)
contracts/openapi.json   generated from the Ninja API; source of the frontend types
frontend/src/
  app/             routes: / (planner), /methodology; layout, providers
  api/             client.ts (fetch + typed errors), types.ts, schema.gen.ts (generated)
  hooks/           useTripParams (URL), useTripPlan (abortable query), useGeocode, useDebouncedValue
  state/           uiStore.ts: transient UI state outside React
  lib/             risk.ts (single risk palette/labels), tripParams, heatmap, geo, format, explain
  components/
    ui/            Button, Field, SegmentedControl, RiskBadge, RiskBar, Alert, Spinner
    planner/       PlannerPage, TripForm, PlaceInput, RecommendationBanner, RouteComparison,
                   CheckpointTable, HeatmapControls, RiskLegend, ResultStates, TripMeta
    map/           TripMap (lifecycle), layers.ts (style), popup.ts, perf.ts
    methodology/   rules tables rendered from /api/rules
frontend/e2e/      Playwright (fixture-mode backend)
frontend/scripts/  copy-maplibre-worker, perf/ (slider, navigation-memory)
```

Code is reused at both ends:
- **One risk definition per side.** `domain/risk.py` holds the risk tables and is also served to the methodology page.
  `lib/risk.ts` holds the colours, labels and letters, which every badge, bar, legend, map layer and table uses.
- **One sampler.** `sample_route` is used for checkpoints, similarity resampling and corridor sampling.
- **One assessor.** `assess` scores checkpoints, the heatmap and the departure-delay search.

## State

| State | Owner | Why |
|---|---|---|
| Trip inputs | URL search params (`useTripParams`) | Shareable, Back/Forward work, survives reload (ADR-017) |
| Form draft | `TripForm` local state | Typing must not trigger searches or URL changes |
| Plan data | TanStack Query cache, key = normalised request | Dedupes, caches for 5 min, **aborts** on key change or unmount |
| Geocode suggestions | TanStack Query, debounced 250 ms | Abortable and cached per query string |
| Selected route, slider hour, heat layer, focused checkpoint | `uiStore` (external store) | The map subscribes outside React, so a slider drag is a single `setFeatureState` pass, not a re-render |
| Map instance | `TripMap` ref | Created once per mount, and fully torn down on unmount |

`resetForSearch()` runs when the plan changes. It selects the recommended route, moves the slider to hour 0 and clears
the focus, so the transient state of a previous trip never leaks into a new one.

## Map lifecycle (`TripMap.tsx`)

1. **Mount:** create the map, add the sources and layers on `load`, and register the click and hover handlers through
   named functions.
2. **When the plan changes:**
   - `setData` the routes, checkpoints and heat cells once;
   - fit the bounds, with the padding depending on the viewport.
3. **When the store changes:** a rAF-coalesced `applyHeat`, which diffs and writes feature-state, plus
   `applySelection` and `applyFocus`.
4. **Unmount:**
   - unsubscribe from the store and call `cancelAnimationFrame`;
   - remove the popup and call `map.off` for every handler;
   - call `map.remove()`, which releases the WebGL context.

The PERFORMANCE §5 measurement showed a flat number of DOM nodes and listeners, and exactly one canvas, after 40
navigations.

MapLibre itself is loaded through `next/dynamic` only once a trip exists, and preloaded when the form gets focus.

## Deployment

- **Frontend:** Vercel, with the root directory set to `frontend/` and `BACKEND_URL` set. The `/api/*` rewrite lives in
  `next.config.ts`.
- **Backend:** `render.yaml` sets up gunicorn plus Redis on Render. Alternatively, `backend/Dockerfile` runs on any
  container host.

  Production settings:
  - `DJANGO_ENV=production` requires `DJANGO_SECRET_KEY` and enables HSTS, the SSL redirect (with the health check
    exempt) and nosniff.
  - whitenoise and GZip are enabled.
  - Ninja throttling allows 30 plans/min and 120 geocodes/min per IP.
- **CI** (`.github/workflows/ci.yml`):
  - backend: ruff, format, mypy (strict), pytest, an OpenAPI drift check and `check --deploy`;
  - frontend: a type drift check, eslint, tsc, prettier, vitest and `next build`;
  - e2e: Playwright against the production build, with a fixture-mode backend.
