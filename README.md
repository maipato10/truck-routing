# Weather-Aware Truck Routing

Enter an origin, a destination, a departure time and a load weight. The app returns:

- **three distinct truck routes**;
- **weather checkpoints every 10, 25 or 50 miles**, each forecast for **the truck's ETA** at that point;
- **risk scoring** using the spec's wind, rain and snow bands and **load rules**;
- a **recommended safest route**, with the reason in plain words;
- a **0–48 h corridor weather heatmap** with a slider that runs at the display's refresh rate and makes no network
  calls.

When no route is safe, it says so and suggests how many hours to delay the departure.

Trips are **within the US for now**, matching the spec's units and US driver rest rules. Everything except the place
search already works worldwide. ADR-022 in [DECISIONS.md](docs/DECISIONS.md) explains how to expand.

Next.js 16 (React 19, TypeScript strict, Tailwind CSS 4, MapLibre) · Django 5 + Django Ninja · Valhalla / OSRM · Open-Meteo · Photon.
No API keys are required.

## User guide (PDF)

**[How the application works — illustrated guide (PDF)](documentation/Weather-Aware-Truck-Routing-How-it-works.pdf)**

A plain-English tour of the app, with screenshots of a real Dallas, Texas → Seattle, Washington trip planned with live
data. It covers entering a trip, reading the recommendation, how the safest route is chosen, the 48-hour weather map,
the weather at each checkpoint, where the data comes from and the phone layout. On GitHub, open the file and use the
download button to save it.

## Works on phones

The app is responsive and tested on phone-sized screens (iPhone SE at 320 px wide, iPhone 13, Pixel 7) and tablets
(iPad Mini), with no sideways scrolling:

- **Phones (under 861 px wide):** everything stacks in the order a driver needs it: the trip form, the recommendation,
  the map, the weather panel and slider, then the route cards and details. On the narrowest screens the departure and
  load fields stack too.
- **Desktop and wide tablets:** a side panel that scrolls on its own, next to a full-height map.
- **Touch:** pinch to zoom the map, tap a route or its tag to select it, and drag the 48-hour slider with a finger.
- The main buttons and text boxes are at least 40 px tall, and Lighthouse scores 100 for accessibility on the mobile profile
  ([PERFORMANCE.md](docs/PERFORMANCE.md) §4).

## Run it locally

You need [uv](https://docs.astral.sh/uv/) and Node 22 or later. From the repo root:

```bash
npm install      # first time only: installs the root, frontend (npm) and backend (uv) dependencies
npm run dev      # starts the API (:8000) and the website (:3000) together, with live routing and weather
```

Open http://localhost:3000 and plan any US trip. No API keys are needed. `Ctrl+C` stops both servers.

`npm run dev:demo` runs an offline demo instead: synthetic routes and a storm, with no internet needed. Search
**Chicago → Denver** with a 45,000 lb load to see the storm, the load rule and the no-safe-route flow.

Each app can also run on its own: `cd backend && uv run python manage.py runserver` and `cd frontend && npm run dev`.

## Test and check

| What | Command |
|---|---|
| Backend: lint, format, types and tests (165, including Hypothesis property tests) | `cd backend && uv run ruff check . && uv run ruff format --check . && uv run mypy . && uv run pytest` |
| Frontend: lint, types, format and Vitest (40 tests) | `cd frontend && npm run lint && npm run typecheck && npm run format:check && npm test` |
| End-to-end | `cd frontend && npx playwright install chromium && npm run test:e2e` |
| Weather-call budget | `cd backend && uv run python manage.py measure_budget` |

The end-to-end run starts its own fixture-mode backend on :8001 and the frontend on :3001.

CI (`.github/workflows/ci.yml`) runs all of the above, plus OpenAPI and generated-type drift checks,
`manage.py check --deploy` and the e2e suite against the **production build**.

## Configuration

Copy `backend/.env.example` and `frontend/.env.example`. Every variable is optional for local development.

| Variable | Where | Purpose |
|---|---|---|
| `BACKEND_URL` | frontend (Vercel) | Where `/api/*` is proxied. Read at build time. |
| `NEXT_PUBLIC_MAP_STYLE_URL` | frontend | Any MapLibre style. The default is OpenFreeMap Positron, which needs no key. |
| `DJANGO_ENV=production`, `DJANGO_SECRET_KEY`, `DJANGO_ALLOWED_HOSTS` | backend | Production mode requires a secret key, and enables HSTS and the SSL redirect. |
| `REDIS_URL` | backend | Shared cache for routes and forecasts across workers. Recommended in production. |
| `PROVIDER_MODE` | backend | `live` (default) or `fixture` |
| `WEATHER_PROVIDER` | backend | `open-meteo`, `fixture` or `disabled`. `disabled` simulates a missing weather key, so every checkpoint is Unknown. |
| `OPEN_METEO_API_KEY` | backend | Optional commercial tier with higher limits |
| `VALHALLA_URL`, `OSRM_URL`, `PHOTON_URL`, `OPEN_METEO_URL` | backend | Point at self-hosted instances |

## Deploy

- **Frontend → Vercel.** Import the repo, set **Root Directory** to `frontend` and set `BACKEND_URL` to the API's
  public URL. The app needs nothing else: there is no CORS, because the browser only talks to its own origin.
- **Backend → Render.** `render.yaml` is a Blueprint for gunicorn plus Redis. It sets `DJANGO_ALLOWED_HOSTS` to
  `.onrender.com` and generates the secret.
- **Backend → any container host.** `backend/Dockerfile` runs collectstatic at build and gunicorn on `$PORT`, with the
  health check at `/api/health`.

## Documentation

| Doc | Contents |
|---|---|
| [User guide (PDF)](documentation/Weather-Aware-Truck-Routing-How-it-works.pdf) | Illustrated, plain-English tour of the app using a Dallas → Seattle trip |
| [PLAN.md](docs/PLAN.md) | Milestones and the 24 spec ambiguities, each with its resolution |
| [DECISIONS.md](docs/DECISIONS.md) | ADR-001…023: providers, risk boundaries, load rules, gusts, Unknown, stretch attribution, ranking, caching, state, styling |
| [ALGORITHMS.md](docs/ALGORITHMS.md) | Every algorithm with its complexity |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Layers, request-flow diagram, folder structure, state ownership, map lifecycle |
| [DESIGN.md](docs/DESIGN.md) | Information hierarchy, the validated risk palette, accessibility |
| [PERFORMANCE.md](docs/PERFORMANCE.md) | API budget (naive vs optimised), cold vs cached latency, slider frame timing, Lighthouse, memory |
| [API.md](docs/API.md) | Endpoints, request and response examples, error codes |
| [LIMITATIONS.md](docs/LIMITATIONS.md) | What it doesn't do, and what would fix each gap |
| [WALKTHROUGH_SCRIPT.md](docs/WALKTHROUGH_SCRIPT.md) | A seven-minute demo script |
