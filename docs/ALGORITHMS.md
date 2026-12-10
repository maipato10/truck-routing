# Algorithms

All of the algorithms below are pure functions in `backend/domain/`. None of them does I/O, they are fully typed, and
each has unit tests plus Hypothesis property tests. The services layer only orchestrates them.

Notation:
- `V` is the number of polyline vertices on a route, after decoding (typically 2k–40k).
- `C` is the number of checkpoints on a route.
- `R` is the number of routes (3).
- `H` is the number of heatmap hours (49).
- `G` is the number of corridor cells (≤ 220).

## 1. Distance along a route — `geo.py`

- `cumulative_distances_m(points)`: a running sum of haversine distances. **O(V)**, computed once per route.
- `locate(cum, d)`: a binary search for the segment containing distance `d`, followed by linear interpolation of the
  position on that segment. **O(log V)**.
- The haversine distance uses a mean Earth radius of 6,371,008.8 m. Over a 1 km segment, its error against the
  ellipsoid is below 0.3%, far below the uncertainty in the road geometry.

## 2. Checkpoints — `sampling.py`

```
n          = max(1, ceil(D / I − ε))          # ε = 1e-9: float noise never adds a micro-checkpoint
distances  = [0, I, 2I, …, (n−1)·I] + [D]     # ceil(D/I) + 1 checkpoints, destination always included
positions  = locate(cum, d) for each d
stretch_i  = (d_{i+1} − d_{i−1}) / 2           # midpoint split (ADR-009); ends use 0 and D
```

**Complexity:** O(V) for the cumulative distances, then O(C log V) to place the checkpoints.

**Property tests:**
- the first checkpoint is at the origin and the last at the destination;
- the spacing is exactly `I` except for the last checkpoint;
- the stretches are non-negative and sum to `D` (this test found the D ≈ 6e-5 m edge case);
- the count equals `ceil(D/I)+1`.

## 3. ETA profile — `eta.py`

1. The routing provider returns a duration and a length for each maneuver. The duration of each maneuver is spread over
   its polyline segments in proportion to their length, which gives `cumulative_seconds[v]` for every vertex. **O(V)**.
2. The driving time at distance `d` is interpolated from that profile. **O(log V)**.
3. With hours of service enabled (ADR-011), `elapsed_with_hos(driving_s)` inserts a 30-minute break after each 8 hours
   of driving and 10 hours off duty after each 11 hours. This takes O(number of breaks) and is closed-form.
4. `eta = departure_utc + elapsed`.

The ETA uses the provider's own per-maneuver speeds instead of a flat average, so a checkpoint on a slow mountain pass
is reached later than a constant-speed model would predict.

## 4. Forecast matching — `forecast_match.py`

An `HourlySeries` stores `start_epoch` and parallel arrays. For an ETA `t`:

```
h0 = floor((t − start) / 3600);  h1 = h0 + 1
value = max(series[h0], series[h1])    per condition; missing if h0 is out of range (ADR-010)
```

**Complexity:** O(1) per checkpoint.

## 5. Risk classification — `risk.py`

- `BandTable.classify(x)` scans 4 boundaries. **O(1)**.
- `assess(conditions, load_lb)`:
  1. classify wind (effective wind), rain and snow separately;
  2. take the worst level;
  3. apply `LOAD_RULES`, which can only escalate;
  4. handle missing inputs (ADR-007).

  It returns the level, the per-condition levels, human-readable reasons and the load rule applied, if any. **O(1)**.

## 6. Route similarity — `similarity.py`

1. Resample both routes every 250 m. **O(V)**.
2. Insert route B's samples into a spatial hash with cells of roughly 500 m. **O(n_B)**.
3. For each sample on A, check the neighbouring cells for a point within 500 m: 3 rows, with the longitude window
   widened by `1/cos(lat)` because longitude cells narrow towards the poles. This is O(1) amortised per sample, so **O(n_A + n_B)** in total, compared with O(n_A·n_B) for a naive pairwise check.
4. `similarity = max(overlap(A→B), overlap(B→A))`. Routes are distinct when it is below 0.80.

**Selecting distinct routes** (`routes._select_distinct`) is greedy. The candidates are taken in provider order, which
puts the fastest first. A candidate is dropped if it takes more than 1.6× the fastest route's time, and is otherwise
kept if it is distinct from every route already kept. That is O(R²) similarity checks, with R ≤ 7 candidates.

**Generating via-points** (`routes.via_point`): take the trip's midpoint and offset it perpendicular to the
origin–destination bearing by ±15% and ±30% of the trip length, using a local equirectangular approximation.

## 7. Corridor grid — `corridor.py`

The buffer is `clamp(6% of the trip length, 25 km, 80 km)`. The cell size is the first rung of the ladder
0.1°, 0.2°, …, 1.0° that gives at most 220 cells.

`cells_within(routes, cell, buffer)` works as follows:
1. Resample each route at a spacing of at most half a cell.
2. For each sample, add every grid cell whose centre lies within the buffer. The candidates are the cells in a
   (2r+1)² window, with r = buffer / cell.

**Complexity:** O(S·r²) per rung. Both S and r grow as the cells shrink (∝ 1/c³), which is why the builder does not
just try 0.1° first. It computes the coarsest rung, predicts the finer rungs from area scaling
`n(c) ≈ n(1.0°)·(1.0/c)²·0.7`, and computes exactly only the first rung that could fit (PERFORMANCE §2).

## 8. Weather lattice — `services/forecasts.py`

`snap(p, lattice) = (round(lat/lattice)·lattice, round(lon/lattice)·lattice)`. `choose_lattice` takes the finest of
0.1°…0.5° that keeps the set of unique snapped checkpoint locations within the 280 budget.

**Complexity:** O(C·R·5). The heatmap cell centres are already on their own lattice and share the deduplicated set.

## 9. Recommendation — `recommendation.py`

`summarize(route)` sums the stretch miles by level and computes the mile-weighted average risk in two forms: known
checkpoints only, and with Unknown counted as High for ranking. **O(C)**.

`rank(summaries)` applies these criteria in order:

| Criterion | Tolerance |
|---|---|
| No Travel miles | 0 |
| Severe miles | 5 |
| High + Unknown miles | 5 |
| Average risk | 0.05 |
| Duration | — |

```
alive = all routes
for each criterion (key, tolerance):
    best = min(key(r) for r in alive)
    drop every r with key(r) > best + tolerance   → record Elimination(r, criterion, gap)
    if one route left: winner, decided_by = criterion; stop
order the eliminated routes by elimination round, then by the same criteria
```

**Complexity:** O(R·K), with K = 5 criteria. It is deterministic, and identical inputs give `decided_by = "tie"`, which
falls back to the provider's order.

`find_clearing_delay(routes, forecasts, max_hours = 48)`: for each delay `δ` from 1 to 48 hours, shift every
checkpoint ETA by `δ`, re-match against the series already fetched, re-assess and re-summarise, and return the first
`δ` at which some route is no longer unsafe.

**Complexity:** O(48·R·C), roughly 48 × 3 × 300 = 43k assessments, which takes about 20 ms in the worst case. It makes
no network calls.

## 10. Heatmap matrices — `trip_planner._heatmap`

For each cell `g`, for each hour `h` in 0…48 and for each layer, the code computes `assess(conditions at (g, departure
+ h))`. The combined layer applies the truck's load. **O(G·H)**, about 10.8k lookups. Identical condition tuples are assessed only once (a memo keyed
by the condition values), and calm cells collapse to a handful of distinct assessments.

On the frontend, `levelsAt(hm, layer, hour, out)` fills a reused `Int8Array` in **O(G)** without allocating, and the
map diffs it against the previous array, calling `setFeatureState` only on the cells that changed.
