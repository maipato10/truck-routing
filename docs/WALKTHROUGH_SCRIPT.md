# Walkthrough script (Loom, about 7 minutes)

**Setup before recording:**
- Two terminals: the backend in **fixture mode** (deterministic storm), and the frontend.
- A second browser tab on the live mode (`PROVIDER_MODE=live` on port 8001, frontend `BACKEND_URL` pointed at it), or
  just say the live numbers out loud.
- The window at 1440×900, with DevTools closed.

```bash
cd backend && PROVIDER_MODE=fixture uv run python manage.py runserver
cd frontend && npm run dev
```

---

### 0:00 — The problem (30 s)

"A dispatcher has a load leaving Chicago for Denver. The question isn't just *which road*. It's *which road is safe
**when the truck is on it***, and *should it leave now at all*. Most weather maps show the weather now. This app shows
the weather at the truck's ETA, at every checkpoint, for three different routes, and applies the load rules from the
spec."

### 0:30 — Search (45 s)

1. Type "Chic" and pick **Chicago** from the suggestions (Photon geocoding, debounced and cached). Then pick **Denver**.
2. Set the departure to the default, the load to **45,000 lb** and the interval to **25 mi**. Leave HOS on.
3. Click **Find safest route**. Point out that the URL changed: "every trip is a shareable link, and Back/Forward
   work."

### 1:15 — The answer first (60 s)

- The banner: "**No safe route at this departure time**. Route B is least bad, with the fewest No Travel miles." Then
  the suggestion: "Leaving 13 h later clears Route A."
- "Here is the ranking order from the spec: fewest Severe, then High, then average risk, then time. I put **No Travel
  first**, because the spec doesn't rank it and a No Travel mile is worse than any Severe one. ADR-013."
- The route cards: the miles-by-level bars, and each losing card's one-line reason it lost.

### 2:15 — The map (60 s)

- Three routes, with the recommended one in navy. Click Route C to select it, and the checkpoint markers and table
  switch to it.
- Click a checkpoint marked **S** or **X** inside the storm. The popup shows:
  - the ETA in local time (point out the timezone change along the trip);
  - the wind, gust, rain and snow values;
  - the reason line. Find one where the load rule fired, for example "wind 35–44 mph with load > 40,000 lb → Severe".
    "That's the load rule escalating it."
- Open the checkpoint table and click **Show** on a row. The map pans to it.

### 3:15 — Heatmap slider (60 s)

- Drag the slider 0 → 48 h. The storm cells move east across Kansas, and the truck markers move along the routes.
- "The whole 49-hour corridor forecast arrives with the plan, so dragging makes **zero network calls**. Each frame only
  recolours the cells whose level changed. One update is about 0.04 ms, and it holds the display refresh rate." Show
  the Network tab staying empty while dragging.
- Switch the layer to Wind, then Rain, then Combined. "Combined includes this truck's load rules, so it agrees with the
  checkpoints."

### 4:15 — The logic, proven (75 s)

- Open `/methodology`. "These tables are rendered from `/api/rules`, the same data the code uses, so the docs can't
  drift."
- Quickly show `backend/domain/risk.py`, where the bands are data, and `tests/domain/test_risk.py`, which tests every
  boundary:
  - 34.5 mph is Moderate;
  - rain at exactly 0.25 is High;
  - rain at exactly 1.00 is Severe and not No Travel, because the spec says "> 1.00";
  - exactly 30,000 lb does not escalate.
- "Every ambiguity I found (24 of them) has a written decision in `PLAN.md` and `DECISIONS.md`, and a test that pins
  it."
- Mention the Hypothesis property tests: "they found a real bug, a 0.00006 m route that produced one checkpoint
  instead of two."

### 5:30 — Performance and robustness (60 s)

- The "Where this data comes from" panel says, in plain words, which road and weather services were used, how many
  requests this search made and how many forecasts came from a recent search. In live mode, Chicago → St. Louis costs 3 calls cold and 0 cached. "Naive would be about 20,000 weather calls
  coast to coast. This is 5." (See the PERFORMANCE.md table.)
- Change the destination mid-request: the old request is **aborted** (Network tab shows it cancelled). "Stale results
  can never render. There's an e2e test for that."
- Navigate to Methodology and back a few times. "The map is torn down properly. I measured 40 round trips: flat DOM,
  flat listeners, one canvas."

### 6:30 — Wrap-up (30 s)

- CI: ruff, mypy strict, about 160 pytest tests, eslint, tsc, Vitest, and Playwright on the production build.
- Deploy: Vercel for the frontend, plus Render or a Docker container with Redis for the API.
- "The three things I'd do next:
  1. self-host Valhalla, so long trips are truck-restricted too;
  2. add ice and visibility to the risk model;
  3. tune the ranking tolerances against real dispatch outcomes."
