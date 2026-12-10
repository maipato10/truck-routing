# Performance

All numbers were measured on 2026-12-10 on an Apple M5 laptop, with the backend running under gunicorn (2 workers,
8 threads) and the frontend as a `next start` production build, using the live providers unless a row says otherwise.
The scripts and commands that produce each table are listed so the numbers can be re-run.

## 1. External API calls per search (the budget)

`uv run python manage.py measure_budget` (backend). "Naive" is one weather request for every checkpoint on every
route plus one for every 0.1° corridor cell, with no deduplication. "Optimised" is what `plan_trip` actually does
(ADR-018).

| Trip | Interval | Checkpoints (3 routes) | Naive requests | Optimised locations | Optimised requests | Lattice |
|---|---|---|---|---|---|---|
| Chicago → St. Louis (~300 mi) | 10 mi | 97 | 590 | 175 | **2** | 0.1° / heatmap 0.2° (122 cells) |
| Chicago → St. Louis (~300 mi) | 25 mi | 41 | 534 | 146 | **2** | 0.1° / heatmap 0.2° (122 cells) |
| Chicago → St. Louis (~300 mi) | 50 mi | 23 | 516 | 135 | **2** | 0.1° / heatmap 0.2° (122 cells) |
| Los Angeles → New York (~2,800 mi) | 10 mi | 866 | 20,513 | 417 | **5** | 0.5° / heatmap 1.0° (189 cells) |
| Los Angeles → New York (~2,800 mi) | 25 mi | 350 | 19,997 | 389 | **4** | 0.5° / heatmap 1.0° (189 cells) |
| Los Angeles → New York (~2,800 mi) | 50 mi | 177 | 19,824 | 356 | **4** | 0.1° / heatmap 1.0° (189 cells) |

Routing costs 1 call (Valhalla, with native alternates). Long trips cost up to 4 (Valhalla fails on distance, then
OSRM is called with alternatives and for the via-point routes). Geocoding is debounced at 250 ms, needs at least 2
characters, and is cached for 24 h on the server.

**Before the lattice and corridor cap** (first version, Los Angeles → New York at 10 mi): 1,110 weather locations in a
burst, which Open-Meteo answered with **429** on about half of the chunks. **After:** 417 locations and 0 failures.

Every plan response includes `meta.external_calls`, giving the calls by provider, the weather locations requested and
the cache hits. The UI explains them in plain words under "Where this data comes from".

## 2. Backend latency: cold vs cached (live providers)

Script: `backend/scripts/latency.py` (`uv run python scripts/latency.py`), which calls the Django test client in-process so that no proxy overhead is included.
"Server" is `meta.timings_ms.total`.

| Trip | Request | Server total | Routing | Weather | Compute | Calls | Payload (JSON / gzip) |
|---|---|---|---|---|---|---|---|
| Chicago → St. Louis | cold, 25 mi | 2,517 ms | 1,265 | 1,222 | 30 | valhalla 1, open-meteo 2 | 193 KB / **16 KB** |
| Chicago → St. Louis | cached | **52 ms** | 6 | 20 | 26 | none | 193 KB / 16 KB |
| Chicago → St. Louis | interval changed to 10 mi | 286 ms | 6 | 244 | 36 | open-meteo 1 (36 new locations) | 220 KB / 19 KB |
| Los Angeles → New York | cold, 25 mi | 6,745 ms | 5,392 | 1,315 | 39 | valhalla 1, osrm 3, open-meteo 4 | 478 KB / **71 KB** |
| Los Angeles → New York | cached | **218 ms** | 81 | 89 | 48 | none | 478 KB / 71 KB |
| Los Angeles → New York | interval changed to 10 mi | 623 ms | 67 | 490 | 65 | open-meteo 1 (31 new locations) | 732 KB / 90 KB |

The cold time is dominated by the public routing servers. Changing the interval or the load reuses the cached routes
(keyed by weight class) and almost every forecast.

**An optimisation found by measuring.** The cached Los Angeles → New York plan first took 676 ms of server time.
Profiling showed that most of it went into building the corridor grid: the code tried a 0.1° grid first, which on a
4,500 km trip means about 1M haversine evaluations, before falling back to coarser cells. The builder now computes the
coarsest rung, predicts the cell counts of the finer rungs from area scaling, and skips the rungs that are clearly over
budget. Result: **676 → 218 ms**, with the same grid as before (`build_corridor` tests unchanged).

Fixture mode (offline, synthetic storm, Chicago → Denver): 580 ms cold, 170 ms cached.

## 3. Heatmap slider: frame timing and network

Script: `frontend/scripts/perf/slider.mjs <trip URL> [--headed]`. It loads a planned trip, then drives the slider one step per animation frame
over 0 → 48 → 0, four times (392 steps), and records every rAF interval and every heat update (`window.__heatPerf`).

| Run | Frames | Mean frame | p95 | Max | Frames > 20 ms | Heat update mean / p95 / max | API calls during drag |
|---|---|---|---|---|---|---|---|
| Headed Chromium (120 Hz display) | 392 | 13.3 ms | 14.2 ms | 15.9 ms | **0** | 0.04 / 0.10 / 0.2 ms | **0** |
| Headless, GPU (Metal), 2 runs | 392 | 16.6 ms | 18.4–18.6 ms | 19.8–21.3 ms | **0–1** | 0.04 / 0.10 / 0.3 ms | **0** |

A heat update (diffing 189 cells and calling `setFeatureState` on the ones that changed) costs under 0.3 ms, so the
slider is limited only by the display's refresh rate. The Playwright e2e asserts that there are **zero `/api` requests**
while sliding and that the update cost stays under 16 ms on every CI run. (CI runners have no GPU, so the e2e logs
frame times but does not assert on them.)

## 4. Lighthouse (production build)

`npx lighthouse <url> --only-categories=performance,accessibility,best-practices,seo`

| Page | Preset | Performance | Accessibility | Best practices | SEO | FCP | LCP | TBT | CLS |
|---|---|---|---|---|---|---|---|---|---|
| `/` (empty planner) | mobile (default) | **98** | 100 | 100 | 100 | 0.9 s | 2.5 s | 10 ms | 0 |
| `/?…` (planned trip, map) | desktop | **95** | 100 | 100 | 100 | 0.2 s | 1.3 s | 0 ms | 0 |
| `/?…` (planned trip, map) | mobile (4× CPU throttle) | 63 | 100 | 100 | 100 | 0.9 s | 4.4 s | 980 ms | 0.012 |

**An optimisation found by measuring.** The home page first scored 75, with a TBT of 1,300 ms, because MapLibre (about
1 MB of JS) was parsed even with no trip to show. MapLibre is now loaded only once a trip exists, and it is preloaded as
soon as the user focuses the form, so it is ready before the plan returns. Home TBT went from **1,300 ms to 10 ms**.

The remaining mobile cost on the trip page is MapLibre's own parse and initialisation on a throttled CPU. That cost is
unavoidable with a WebGL map and is noted in LIMITATIONS.

## 5. Memory and cleanup on navigation

Script: `frontend/scripts/perf/navigation-memory.mjs <trip URL> [rounds]`. It loads a trip, then navigates to `/methodology` and back 40 times, forcing GC
before each sample.

| Round | JS heap | DOM nodes | JS listeners | Map canvases |
|---|---|---|---|---|
| 0 | 11.0 MB | 1,631 | 423 | 1 |
| 10 | 13.7 MB | 1,632 | 428 | 1 |
| 20 | 13.8 MB | 1,632 | 428 | 1 |
| 30 | 14.0 MB | 1,632 | 428 | 1 |
| 40 | 14.4 MB | 1,632 | 428 | 1 |

The DOM node count, listener count and canvas count are flat. The heap stays near 14 MB after warm-up, and there were
0 console errors.

A false positive is worth noting. The first version of the script used Playwright's `waitForSelector`, which returns an
`ElementHandle`. Each handle pinned a whole detached results tree, growing by about 1,500 nodes per round. A heap
snapshot's retainer path (`(Global handles) / DevTools console → route card → …`) showed that the test harness held
those nodes, not the app. Locators, which hold no handle, show the flat profile above.

## 6. Live site on free hosting (Render + Vercel, browser downloads the weather)

Measured on 2026-12-11 against https://frontend-six-lemon-55.vercel.app with Playwright (headless Chromium, home
connection), running the rubric's manual test script. The server is Render's free plan: one worker and a small CPU
share, so it is slower than the laptop numbers above.

| Test | Result |
|---|---|
| Server asleep → awake | First request up to about a minute after 15 min idle; 0.45 s once awake. |
| 1. Dallas → Waco, 10 mi | 11, 12 and 13 checkpoints on routes A, B and C; every gap exactly 10 mi; the last one sits on the destination (4.6, 2.4 and 5.1 mi after the one before). |
| 2. Los Angeles → New York, 50 mi, first search | 43 s on screen (routes computed for the first time); 3 API calls, 4 Open-Meteo requests for 356 points, 0 failures. |
| 2. Same search after a page reload | 15.6 s on screen. Server: 5.0 s per plan call, of which 3.6 s preparing the trip, 0.7 s scoring; browser download 0.6 s. |
| 4. Slider, 96 steps | 0 network requests; median frame 16.7 ms, 95th percentile 16.8 ms (60 fps). |
| 5. Change an option mid-search, then away and back 10 times | The search in flight was cancelled; going back reused the result (3 trip API calls in total). Heap 26 MB before and after, 1 map canvas. The only console errors were Open-Meteo refusing this address (see below). |
| 6. Browser cannot reach Open-Meteo | HTTP 200 with every checkpoint Unknown (none Low), "No recommendation: weather data could not be retrieved", and "The weather could not be loaded for 140 of 140 places…". |
| 3. 45,000 lb in wind | Not measurable live that day: after the tests above, Open-Meteo answered "Daily API request limit exceeded" for this address, so all weather was Unknown. The load rules are covered by the table-driven tests in `tests/domain/test_risk.py`. |

**Where the time went (before):** one search is two server calls (ADR-024), and each prepared the trip again: about
3.6 s twice. **Change:** the second call now reuses the first one's preparation (5-minute in-memory reuse, tested in
`test_one_search_prepares_the_trip_once`). Expected saving about 3.6 s a search; re-measure after the deploy.

**Cache benefit in the browser:** forecasts are kept for 30 minutes per point. Changing the rest-break option or the
departure keeps the same points, so a re-plan downloads nothing; a full page reload starts empty.

**Open-Meteo budget per address:** each weather point counts as one call. Today's testing (dozens of searches, mostly
long trips) used up the 10,000-a-day allowance of this connection. See LIMITATIONS.md.

