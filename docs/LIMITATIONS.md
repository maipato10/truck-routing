# Limitations

These are known gaps, stated plainly, with what would close each one.

## Data and providers

- **US trips only, for now.** The place search only suggests US locations, because the spec is US-based (mph, inches,
  lb and US driver rest rules). Routing, weather, time zones and the map already work worldwide, so expanding is a
  contained change. ADR-022 lists the steps: widen the search filter, add rest rules per region, and optionally add
  metric display.

- **The public routing servers are demo-grade.** valhalla1.openstreetmap.de and router.project-osrm.org are rate-limited
  and come with no uptime guarantee. A cold coast-to-coast plan spends about 5 s in routing alone.
  *Fix:* run Valhalla yourself (one Docker image plus the US OSM extract) and point `VALHALLA_URL` at it.
- **Long trips are not truck-restricted.** The public Valhalla instance rejects trips longer than 1,500 km, so those fall
  back to OSRM's **car** profile, with speeds capped at 65 mph. Bridge heights, hazmat and truck restrictions are then
  ignored. The UI says this whenever OSRM was used. A self-hosted Valhalla, which has no distance limit, closes the gap.
- **Truck dimensions are not collected.** Valhalla receives only the weight (35,000 lb tare plus the load). Height,
  width, axle count and hazmat class would need more form fields.
- **The weather data is model output, not observations.** Open-Meteo blends NWP models (HRRR/GFS for the US) at
  roughly 3–13 km resolution. Gusts and convective rain are the least reliable, and both matter most here.
- **Precipitation is hourly accumulation**, used as the in/hr rate the spec describes. A 10-minute downpour inside an
  hour is averaged away.
- **No ice, visibility, fog or temperature.** The spec's model covers wind, rain and snow only, and freezing rain is
  counted as rain. These would be natural additions to `risk.py`.
- **The forecast horizon is 5 days.** The 48-hour heatmap from the departure time must fit inside Open-Meteo's 8-day
  forecast, so departures are capped at 5 days ahead. Forecast skill beyond 3 days is low anyway.
- **Coarse weather on cross-country trips.** To stay within the free-tier budget (ADR-018), checkpoints on very long
  trips snap to a 0.5° lattice, so a checkpoint can sit up to about 28 km from its weather point. The heatmap uses 1.0°
  cells. The lattice used is in each plan response (`meta.weather_lattice_deg`). A paid Open-Meteo key (`OPEN_METEO_API_KEY`) allows a
  finer budget.

## Model

- **ETAs ignore traffic, weather slow-downs and stops for fuel or loading.** HOS rest is modelled. A real dispatcher
  would add dwell time.
- **The truck does not stop for weather.** If a route is Unsafe, the app recommends a delay but does not plan a "wait
  out the storm at mile 300" itinerary.
- **The recommendation tolerances (5 mi, 0.05) are judgment calls** (ADR-015). They are named constants with tests,
  but they have not been tuned against real outcomes.
- **Three routes at most.** Via-points can only produce so much variety. On corridors with a single highway (for
  example through mountain passes), fewer than 3 distinct routes may come back. The UI then says so rather than show
  near-duplicates.

## Product and engineering

- **No accounts, history or saved trips** (ADR-017). Trips are shareable through the URL.
- **The cache is in memory without Redis.** With several gunicorn workers and no `REDIS_URL`, each worker has its own
  cache, so the hit rates in PERFORMANCE.md assume Redis or a single worker. `render.yaml` provisions Redis.
- **Mobile performance with a map is moderate.** Lighthouse mobile scores the trip page 63, held down by MapLibre's
  roughly 1 MB of JS parsed on a 4× throttled CPU. The planner without a map scores 98, and desktop 95. A static map
  image for the first paint could help.
- **No offline support or PWA.**
- **The fixture storm is synthetic.** The e2e and demo mode use deterministic fake weather. They test the pipeline, not
  the meteorology.
- **No production deployment yet.** The configuration is ready, but hosting accounts and API keys need a human (see
  the README).

- **Free hosting sleeps.** `render.yaml` uses Render's free plans. The API sleeps after 15 minutes without traffic and
  takes up to a minute to wake. The website pings `/api/health` when it opens, so the API is usually awake by the time a
  place is typed, and a search that runs long says the server is starting up. It runs one gunicorn worker to fit the
  free plan's 512 MB. Fix: the paid Starter plan with two workers.
- **Weather and place search depend on the user's browser reaching Open-Meteo and Photon (ADR-024).** Free cloud hosts
  share an address that these free services limit or refuse, so the browser downloads them. A network that blocks those
  sites (some company networks) shows Unknown weather or no suggestions. Forecasts are no longer shared between users
  through the server cache. Fix: an Open-Meteo API key (`OPEN_METEO_API_KEY`), which moves the weather back to the server.
- **Each internet address has its own Open-Meteo allowance, and long searches use it fast.** The free tier counts
  one call per weather point: about 600 a minute, 5,000 an hour and 10,000 a day. Los Angeles → New York needs about
  356 points, so one address can run about one long search a minute, 14 an hour and 28 a day; short trips cost far
  less, and a repeat within 30 minutes costs nothing (browser cache). Past the limit, the weather shows as Unknown and
  no route is recommended. This happened during testing on 2026-12-11 ("Daily API request limit exceeded"). Fix: an
  Open-Meteo API key.
