# Architecture Decision Records

Each ADR records the context, the decision and its consequences. Where the spec is ambiguous, the ADR names
the gap (A1–A24 in `PLAN.md`) and the test that pins the behaviour. Code comments cite these numbers.

---

## ADR-001 — Monorepo: Django + Ninja API, Next.js App Router frontend, shared OpenAPI contract

**Context.** The spec asks for Next.js and Django, with Vercel for the frontend. The two halves must agree on a fairly
rich response: routes, checkpoints, a heatmap matrix and the recommendation.

**Decision.** There is one repo with two parts:
- `backend/`: Django 5 and Django Ninja (Pydantic v2), managed by `uv`.
- `frontend/`: Next.js 16, React 19 and TypeScript strict.

The backend exports `contracts/openapi.json`, and `openapi-typescript` generates `frontend/src/api/schema.gen.ts` from
it. CI fails if either drifts.

The browser only ever calls `/api/*` on its own origin. Next rewrites those requests to `BACKEND_URL`, so there is no
CORS in production and no backend URL baked into client JS.

**Consequences.** A field rename becomes a type error in the frontend. The rewrite adds one hop through Vercel's edge;
that is acceptable because plan requests are seconds-scale and the payload is gzipped.

## ADR-002 — Routing: Valhalla `truck` costing, OSRM fallback, providers behind Protocols

**Context.** The routes need to be truck-legal and should react to weight. Free public routers have limits: the public
Valhalla instance rejects trips longer than 1,500 km, and OSRM has no truck profile.

**Decision.** `RoutingProvider` is a Protocol with one implementation per provider:
- **Valhalla** (`costing=truck`, `weight` = 35,000 lb tare + load in tonnes, `alternates=2`) is the primary.
- **OSRM** (car profile, with speeds capped at 65 mph so that ETAs reflect truck limits) is the fallback.

The provider chain falls through on outages and on the Valhalla distance limit. A "no route" answer is final and does
not fall through. The response says which provider was used, and the UI shows a warning when OSRM was used.

**Consequences.** Coast-to-coast trips use OSRM routing, so they are not truck-restricted. This is documented in
LIMITATIONS. Moving to a self-hosted Valhalla only takes changing `VALHALLA_URL`.

## ADR-003 — Weather and geocoding: Open-Meteo and Photon; deterministic fixture providers

**Decision.**
- **Open-Meteo**: hourly `wind_speed_10m`, `wind_gusts_10m`, `rain`, `showers` and `snowfall`, in mph and inches, with
  multi-location requests (`latitude=a,b,c`) and 8 forecast days. It needs no key on the free tier, and
  `OPEN_METEO_API_KEY` enables the commercial endpoint.
- **Photon**: geocoding, free and keyless. Results are limited to the US, cities are searched first for partial words (plain
  Photon ranked "D Alley" streets above Dallas for "Dall"), and street addresses are searched when the text has a digit.
- **Fixture providers** for routing, weather and geocoding (`PROVIDER_MODE=fixture`). They return three synthetic routes
  and a storm that drifts east across Kansas. These power the e2e test, offline development and a reproducible demo.
- `WEATHER_PROVIDER=disabled` simulates a missing or invalid weather key, which produces all-Unknown checkpoints and a
  clear banner.

---

## ADR-004 — Band boundaries (A1–A4)

The spec's bands are written as integers or share endpoints. The rules adopted:
- **Half-open bands.** A value between the written bands goes to the lower one: 34.5 mph is Moderate. Forecast values
  are never rounded before classification.
- **A shared endpoint goes to the higher band.** Rain 0.25 is High and 0.50 is Severe; snow 1.0 is High and 2.0 is
  Severe. This is the safety-first reading.
- **An explicit strict inequality is honoured.** No Travel is "> 1.00 in/hr" for rain and "> 3.0 in/hr" for snow, so
  exactly 1.00 in/hr of rain is Severe and exactly 3.0 in/hr of snow is Severe.

The rules are encoded as data (`BandTable` / `Boundary(value, inclusive)` in `backend/domain/risk.py`) and served
verbatim at `/api/rules`, so the methodology page can never disagree with the code. Every boundary has a test in
`tests/domain/test_risk.py`.

## ADR-005 — Load rules: strict thresholds, escalate only (A5, A7)

- "> 30,000 lb" and "> 40,000 lb" are strict, so exactly 30,000 lb does not escalate.
- Wind ≥ 55 mph is No Travel for any load. Wind of 45–54 mph with a load over 30,000 lb is No Travel. Wind of
  35–44 mph with a load over 40,000 lb is Severe.
- The result is `max(weather level, load level)`. A load rule never lowers a level.
- "Load" is the cargo weight the user enters. Truck tare is used only for routing (ADR-002).
- The checkpoint reports `load_rule_applied`, and the UI says, for example, "Severe because of a 45,000 lb load in
  38 mph wind".

## ADR-006 — Combining wind, rain and snow (A6)

The checkpoint level is the **worst** of the three condition levels, and the load rules are applied after that. The
per-condition levels are returned as well (`by_condition`), so the UI can explain which condition drove the result. No
weighting or additive scoring is used: the spec's bands are categorical, and summing them would invent a risk model
the spec does not contain.

## ADR-007 — Gusts and missing data (A8, A10)

- **Gusts.** Effective wind = `max(sustained, gust / 1.45)`. The factor 1.45 is the ratio in the NWS High Wind Warning
  criteria (40 mph sustained or 58 mph gusts). This lets the single wind table respond to gusty days without treating
  every 26 mph gust as Moderate.
- **Missing data never becomes Low.** If an input is missing, the level is `Unknown`, unless a known input is already
  No Travel, which cannot be made worse. The `at_least` field carries the known lower bound. The "Unknown" status is
  carried through ranking (ADR-015), the UI, the heatmap (grey cells) and the recommendation banner.

## ADR-008 — Checkpoint placement and timezones (A17, A18)

- The checkpoints for distance `D` and interval `I` sit at `0, I, 2I, …` with the destination appended:
  `ceil(D/I) + 1` points. A 1e-9 tolerance stops float noise from adding a zero-length checkpoint just before the
  destination. Hypothesis found the micro-route case (D ≈ 6e-5 m), and the destination is now always included.
- Distances come from the route's own polyline (haversine on cumulative vertices) and are interpolated by binary search.
  This is the road distance, not a straight line.
- The departure time is local to the origin, using the timezone looked up from the coordinates with `timezonefinder`.
  All internal times are UTC. Each checkpoint's ETA is shown in that checkpoint's own timezone, so crossing a time zone
  is visible.
- Forecasts are fetched for 8 days. An ETA past the end of the series is `Unknown` and labelled "beyond forecast
  horizon".

## ADR-009 — Which stretch of road a checkpoint represents (A11)

Each mile of road is attributed to its **nearest** checkpoint: the boundaries are the midpoints between consecutive
checkpoints. Every "Severe miles" or "High miles" figure is a sum of these stretches, so the miles by level add up
exactly to the route length (a property test checks this). The alternative was to give each checkpoint the miles
behind it, which would bias against the origin and ignore weather just past the checkpoint.

## ADR-010 — Matching forecasts to ETAs (A16)

For an ETA of `t`, the code takes the forecast hours `floor(t)` and `floor(t)+1` and uses the **worse** of the two for
each condition. It does not interpolate. Interpolation would average a storm's peak away, and the worse-of-two rule
hedges against the ±30 min error in our own ETA. Tested in `tests/domain/test_eta_match.py`.

## ADR-011 — Hours of service (A19)

ETAs can include the FMCSA solo-driver limits:
- a 30-minute break after 8 hours of driving;
- 10 hours off duty after 11 hours of driving.

The box starts unticked (the user asked for this). When ticked, rest stops appear on the route card. Tick it for one
driver: without the rests, a 1,000-mile trip would be scored against weather the truck will never see.

## ADR-012 — "Three distinct routes" (A22)

**Similarity** is `max(overlap(a→b), overlap(b→a))`. Overlap is the fraction of 250 m-resampled points on one route
that lie within 500 m of the other route (found through a grid-hash lookup). Taking the maximum stops a short route that
is fully contained in a longer one from passing as distinct. Routes are **distinct when similarity < 0.80**. Hausdorff
distance was rejected because a single far point dominates it, so two routes that share 95% of their road could still
look "distinct".

**Generating alternatives.** The steps are:
1. Use the provider's native alternates.
2. If fewer than 3 distinct routes come back, route through perpendicular via-points at ±15% and ±30% of the trip
   length off the midpoint. Any candidate more than 1.6× the length of the fastest route is rejected.
3. If routes are still missing, the next provider is tried.

If fewer than 3 distinct routes exist (for example on an island or a single road), the response says so and the UI
shows the reason. A near-duplicate is never padded in.

## ADR-013 — No Travel miles rank first (A12)

The spec orders the criteria as fewest Severe miles, then High miles, then average risk, then time. It does not mention
No Travel. A No Travel mile is categorically worse than a Severe mile, so **fewest No Travel miles** comes before
fewest Severe miles. Without this, a route with 1 Severe mile could lose to a route with 10 No Travel miles and 0
Severe.

## ADR-014 — "Average risk" (A13)

Average risk is mile-weighted on the 0–4 scale (Low 0 … No Travel 4), summed over the stretches from ADR-009. A per-
checkpoint average was rejected because checkpoint density varies with the interval and, at the destination, with the
final short stretch. For ranking, Unknown counts as High (2), which keeps "we don't know" from looking safe. The UI
shows both the ranking value and the known-only value.

## ADR-015 — Ties and near-ties (A14)

The ranking is a **lexicographic elimination with tolerances**:

| Criterion | Tolerance |
|---|---|
| No Travel miles | 0 |
| Severe miles | 5 mi |
| High miles (+ Unknown) | 5 mi |
| Average risk | 0.05 |
| Travel time | — |

At each criterion, every route more than the tolerance worse than the best surviving route is eliminated, and the
reason is recorded. So "2 Severe miles vs 3" goes on to the next criterion, and two routes are never separated by a
forecast's rounding noise. The banner names the criterion that decided the result ("fewest Severe miles" or "fastest
among equally safe routes"). Each losing card says why it lost.

## ADR-016 — When every route is unsafe (A15)

If every route has No Travel miles, or every route has more than 5 Severe miles, the following happens:
- The routes are still ranked, and the least-bad route is marked.
- The banner says **"No safe route at this departure time"**.
- The backend searches departure delays of 1–48 hours **using the forecasts it has already fetched**, re-timing the
  checkpoints but making no new calls. It suggests the earliest delay at which any route clears, or says that none does
  within 48 hours.

The app never recommends driving into No Travel conditions without saying so.

---

## ADR-017 — No database; the trip lives in the URL

The app has no accounts and no saved data. Every input is in the query string (`from`, `fromLat`, `fromLon`, `to`, …,
`dep`, `load`, `iv`, `hos`). That makes every result shareable and bookmarkable, and Back/Forward navigate between
trips. The backend recomputes a plan from the cached routes and forecasts in about 50–220 ms. Django runs with
contenttypes only; adding a database later would be additive.

## ADR-018 — API budget: dedupe, snap to a lattice, cap the corridor, cache

**Context.** A naive design makes one weather call per checkpoint per route plus one per heatmap cell. For Los Angeles
→ New York that is about 20,000 calls, and Open-Meteo's free tier returns 429 errors at around 1,100 locations in a
burst.

**Decision.**
1. **Snap checkpoint positions to a lattice.** The lattice is adaptive: the smallest of 0.1°…0.5° that keeps the
   checkpoint locations within 280.
2. **Heatmap grid.** The corridor uses a grid whose cell size goes up in steps of 0.1° to 1.0° until the cells fit in
   220. The buffer is 6% of the trip length, clamped to 25–80 km.
3. **Dedupe** every location needed by the three routes and the heatmap, then fetch them in chunks of 100 with 4
   requests in parallel.
4. **Cache** forecasts for 30 minutes per location and routes for 6 hours. The cache key covers the provider chain and
   a weight class. Changing the interval or load reuses almost everything.
5. Return `meta.external_calls` with every plan, so each search's budget is visible. The numbers are in
   PERFORMANCE.md.

**Consequences.** A 300-mile trip costs 2 weather requests and a 2,800-mile trip costs 4–5, from cold. A cross-country
checkpoint can sit up to about 25 km (0.5° / 2) from its weather point, which is well within the forecast model's own
resolution at that range. The lattice used is reported to the UI.

## ADR-019 — Frontend state: URL → server cache → a small UI store

- **The URL** owns the trip inputs (ADR-017). `useTripParams` parses and serializes them, with validation.
- **TanStack Query** owns server data. The query key is the normalised request. Changing the key or unmounting
  **aborts** the in-flight fetch (the `AbortSignal` is passed to `fetch`), so a stale response can never render.
- **A tiny external store** (`useSyncExternalStore`) owns transient UI state: the selected route, the slider hour, the
  heat layer and the focused checkpoint. The map subscribes to it directly, outside React, so dragging the slider does
  not re-render the React tree. Only the slider label and legend re-render.
- The form keeps its own local state until submit. Typing does not touch the URL.

## ADR-020 — Heatmap: precompute everything, recolour with feature-state

The backend returns, for each corridor cell, the level for each of the 49 hours (0–48) for each layer (`combined`,
`wind`, `rain`, `snow`), as integer rows (0–4, `null` = Unknown), plus the raw values used for tooltips. The polygon
GeoJSON is built once. When the slider moves, levels for the new hour are read into a reused `Int8Array` and diffed against what the GPU already has:
- it changes only `feature-state.lvl`, and only for cells whose level changed between the two hours;
- updates are coalesced to one per animation frame.

Dragging the slider makes **no network calls and no `setData`**. Measured: a mean of 0.04 ms per update and 0 frames
over 20 ms (PERFORMANCE.md). The "Combined" layer applies this truck's load rules, so it matches the checkpoints. The
per-condition layers show the raw weather bands (A21).

## ADR-021 — Errors and partial data

- Every failure mode has a typed code and a UI state:
  - `same_place`, `departure_in_past` and `departure_too_far` return 422;
  - `no_route` returns 404;
  - `routing_unavailable` and `geocoder_unavailable` return 502.
- A failed weather chunk is **partial data**, not an error. The affected checkpoints are Unknown, a warning names how
  many there are, and the rest of the plan stands.
- One retry with linear backoff is made for 429, 5xx responses and timeouts. 4xx responses are not retried.

## ADR-022 — Geographic scope: US trips for now, built to expand

**Context.** The spec does not name a country, but it is written for the US. Its thresholds are in mph and in/hr, loads
are in lb, and its example of driver rest rules is US hours-of-service. A worldwide place search also makes type-ahead
noisy: plain Photon offered "D Alley" streets ahead of Dallas for "Dall".

**Options considered.**
1. US only.
2. North America (US, Canada and Mexico).
3. Worldwide.

**Decision.** US only, for now. Only **the place search** enforces this. Everything else is already global:
- routing (Valhalla/OSRM run on worldwide OpenStreetMap data);
- weather (Open-Meteo is global);
- time zones (looked up from the coordinates);
- the map.

**Consequences and how to expand.** Supporting more countries later is a small, contained change:
1. **Place search:** in `backend/providers/photon.py`, widen `US_BBOX` and the `countrycode == "US"` filter in
   `_is_us`. They could become a setting, such as an env var listing the allowed countries.
2. **Rest rules:** `backend/domain/eta.py` models US hours of service (a 30-minute break after 8 h, 10 h off after
   11 h). Other regions have their own rules, for example EU 561/2006, which requires a 45-minute break after 4.5 h and
   allows 9 h of driving a day. Add one rule set per region and pick it from the origin's country.
3. **Units:** the risk thresholds stay as the spec defines them. For metric users, convert km/h and mm/h for display
   only, in `frontend/src/lib/format.ts`.
4. **Truck routing:** the public Valhalla server already covers the world, with the same 1,500 km limit (ADR-002).

## ADR-023 — Styling: Tailwind CSS 4

**Context.** The spec, prompt and rubric do not name a styling tool. The first build used CSS Modules (built into
Next.js, no extra dependency), but the owner's other Next.js projects use Tailwind. Matching the owner's stack makes the
code familiar to the people who will maintain it.

**Options considered.**
1. CSS Modules (the first build).
2. Tailwind CSS 4.
3. A component kit (shadcn/ui, MUI). Rejected: the app has few, small components, and a kit's theme would have to be
   overridden to keep the risk colours and contrast checked in DESIGN.md.

**Decision.** Tailwind CSS 4, set up the way this Next.js version documents it: `@tailwindcss/turbopack` in
`next.config.ts` and `@import "tailwindcss"` in `src/app/globals.css`.
- **Design tokens** (surfaces, text, accent, navy, borders, radius, shadow, the 861 px desktop breakpoint) are defined
  once in `@theme` in `globals.css`, so they become classes such as `bg-surface-1`, `text-muted` and `desk:grid`.
- **Risk colours stay in `src/lib/risk.ts`.** The map layers need them as JavaScript values, so they are applied with
  inline styles, not classes. One source of truth for both the UI and the map.
- **`cn()`** (`src/lib/cn.ts`, clsx + tailwind-merge) joins classes so a caller's `className` overrides a component's
  default (for example a smaller button height).
- **`prettier-plugin-tailwindcss`** sorts classes, so diffs stay small.

**Consequences.**
- Tailwind puts its classes in CSS layers, and CSS outside a layer beats them. MapLibre's own stylesheet sets
  `position: relative` on the map container, so that one element uses `absolute!` (important). Watch for this when
  styling anything MapLibre also styles.
- Tailwind's base reset removes default heading sizes, list bullets and margins. Pages with running text (the rules
  page) style those explicitly, and the checkpoint popup sets its list bullets inline.

## ADR-024 — The browser downloads the weather and place suggestions

**Context.** On Render's free plan, every search showed all checkpoints as Unknown. The server log said
`open-meteo rate_limited`, and Photon refused the connection outright, even for a tiny Austin → San Antonio trip. From a
home connection both answered normally. Open-Meteo's free tier limits each internet address, and a free cloud host
shares one outgoing address between many apps, which use up the allowance first.

**Options considered.**
1. A paid Open-Meteo key (about €29 a month). Already supported (`OPEN_METEO_API_KEY`), but not free.
2. Another free host. Most share outgoing addresses the same way, so the same limit is likely.
3. Let each user's browser download the forecasts and the suggestions. Both services allow browsers (CORS `*`), and each
   user then has their own allowance, as on a home connection.

**Decision.** Option 3, with the server still doing all the thinking:
1. `POST /api/trips/weather-needs` plans the routes (cached 6 h) and returns the lattice points and the hours needed:
   departure − 1 h to the latest arrival + 48 h (the delay search) + 2 h.
2. The browser downloads those points from Open-Meteo, with the same request and parsing as the server provider
   (`src/api/openMeteo.ts` mirrors `providers/open_meteo.py`): 100 places a request, 4 at a time, one retry, and a 30-min
   in-memory cache, as on the server.
3. `POST /api/trips/plan` with `forecasts` scores them. Missing or malformed points are Unknown, never Low.

Place suggestions go straight to Photon from the browser (`src/api/photon.ts` mirrors `providers/photon.py`).

**Safeguards.**
- **Uploaded forecasts are never cached on the server.** They only change the uploader's own result, so one user cannot
  change what another sees.
- **The upload is bounded:** at most 1,000 points and 192 hours each (a cross-country trip sends about 0.8 MB);
  `DATA_UPLOAD_MAX_MEMORY_SIZE` is 8 MB.
- **A secret key never reaches the browser:** with `OPEN_METEO_API_KEY` set, the server downloads.
- **Fixture and test weather stay on the server,** so the offline demo and the tests are unchanged.
  `NEXT_PUBLIC_PLACE_SEARCH=api` keeps place search on the API for them.

**Consequences.**
- A search is two API calls instead of one. Measured on the free server, preparing the trip (routes from cache,
  checkpoints, corridor) took about 3.6 s per call, so the first version did it twice. The server now keeps each
  prepared trip in memory for 5 minutes, and the second call reuses it (`_prepare_reused`, tested).
- Forecasts are no longer shared between users through Redis. Each browser keeps its own for 30 minutes.
- `WEATHER_FETCH=server` restores the old flow on a host with its own address. `meta.weather_downloaded_by` and
  "Where this data comes from" say which one ran.

