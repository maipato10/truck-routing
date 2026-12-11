# Plan

Written before any code. It lists the milestones, the gaps in the spec and the default chosen for each.
Each decision is recorded in full in `DECISIONS.md`.

## Milestones

1. **Domain core (pure Python, unit + property tests)**: units, risk classification, load rules,
   checkpoint sampling, ETA profile and hours of service, forecast time matching, mile attribution,
   route similarity, corridor grid, recommendation and the departure-window search.
2. **Providers behind interfaces**: Valhalla (truck routing) with OSRM as fallback, Open-Meteo (weather),
   Photon (geocoding), and deterministic fixture providers for tests and the e2e run.
3. **Services + API (Django + Django Ninja)**: `plan_trip` orchestration, forecast cache and batching,
   external-call accounting, OpenAPI schema, then TypeScript types generated from it.
4. **Frontend (Next.js App Router, TS strict, MapLibre)**: form, map, comparison, heatmap slider and
   all UI states. URL state, abortable queries, map cleanup.
5. **Quality**: Vitest, Playwright e2e, ruff/mypy/eslint/tsc, GitHub Actions CI.
6. **Measure**: API call budget, cold vs cached latency, slider frame timing, Lighthouse.
7. **Docs**: README, DECISIONS, ALGORITHMS, ARCHITECTURE, DESIGN, PERFORMANCE, API, WALKTHROUGH_SCRIPT, LIMITATIONS.

## Ambiguities found in the spec, with the default chosen for each

| # | Ambiguity | Resolution (ADR) |
|---|---|---|
| A1 | Wind bands are written as integers (25–34, 35–44). Where does 34.5 mph fall? | Half-open bands `[25,35)`, `[35,45)`, `[45,55)`, so 34.5 counts as Moderate. No rounding. |
| A2 | Rain 0.25 and 0.50 appear in two bands each | A shared boundary goes to the **higher** (safer) band: 0.25 is High, 0.50 is Severe |
| A3 | Rain exactly 1.00 | The spec says No Travel is "> 1.00", so 1.00 is **Severe** (explicit strict inequality wins) |
| A4 | Snow 1.0 and 2.0 shared; 3.0 vs "> 3.0" | Same as rain: 1.0 is High, 2.0 is Severe, 3.0 is Severe |
| A5 | Load "> 30,000" / "> 40,000": exactly 30,000 / 40,000? | Strict: exactly 30,000 lb does **not** escalate |
| A6 | How do wind, rain and snow combine? | Take the worst of the three, then apply the load rules, which can only escalate |
| A7 | Load rule vs a worse weather level (e.g. 40 mph + 45k lb but rain No Travel) | `max(weather level, load level)`. A load rule never downgrades |
| A8 | Sustained wind or gusts? | Both: `effective wind = max(sustained, gust / 1.45)`. The factor comes from NWS advisory/warning criteria |
| A9 | Rain or precipitation? Snow as depth or water? | Rain = `rain + showers` (liquid, in/hr). Snow = `snowfall` depth (in/hr) |
| A10 | Missing / failed forecast | `Unknown`. Never Low. Unknown miles count as High when ranking and are always shown |
| A11 | What stretch of road does a checkpoint represent? | Each road mile goes to its nearest checkpoint (midpoint split). The stretches sum to the route length |
| A12 | Where do No Travel miles rank? | First, ahead of Severe |
| A13 | "Average risk": per checkpoint or per mile? Which scale? | Mile-weighted, scale Low 0 … No Travel 4 |
| A14 | Ties and near-ties | Lexicographic elimination with tolerances (No Travel 0 mi, Severe/High 5 mi, avg 0.05). Then time |
| A15 | Every route unsafe | Still rank them, flag "no safe route", search departure delays of 1–48 h with forecasts we already have |
| A16 | ETAs fall between forecast hours | Worst of the two bracketing hours (a hedge against ETA error) |
| A17 | Departure timezone | The departure time is local to the origin (timezone from coordinates). Everything internal is UTC. ETAs are shown in each checkpoint's local zone |
| A18 | ETA beyond the forecast horizon | Fetch 8 days. Anything past the series is Unknown ("beyond forecast horizon") |
| A19 | Driver rest breaks | Model FMCSA HOS (30-min break after 8 h, 10 h off after 11 h). Off at first; tick the box for one driver |
| A20 | What does the 0–48 h heatmap slider mean? | Hours after departure. The label gives the local time at the origin |
| A21 | Does the heatmap apply load rules? | Yes for the "Combined" layer (it is this truck's risk). The per-condition layers do not |
| A22 | Fewer than 3 or near-identical alternatives | Overlap similarity. Generate extras through perpendicular via-points |
| A23 | Load weight vs routing | The truck profile weight = 35,000 lb tare + load. This drives weight-restricted roads in Valhalla |
| A24 | Valid input ranges | Load 0–80,000 lb. Departure from 1 h ago to 5 days ahead (departure + 48 h heatmap must fit in the 8-day forecast). Interval ∈ {10, 25, 50} |
