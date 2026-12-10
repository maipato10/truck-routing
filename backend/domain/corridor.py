"""Corridor grid for the weather heatmap.

The corridor is the set of square lat/lon cells whose centre lies within `buffer_m` of any route.
Cell sizes come from a fixed ladder of multiples of 0.1°, and centres sit at multiples of the cell
size. Two things follow:
* centres always lie on the 0.1° lattice that checkpoint forecasts are deduplicated on, so the
  heatmap and the checkpoints share forecast cache entries, and
* the same area produces the same cells across searches, which makes cross-search caching work.

The smallest size whose cell count is <= max_cells wins. That bounds weather calls for any trip
length (coast to coast gets coarser cells, a 100-mile trip gets 0.1°).

Complexity per attempt: O(S · r²) where S = route samples (spacing ≤ half a cell) and r = buffer
radius in cells. Both grow as cells shrink (∝ 1/c³ overall), so blindly trying 0.1° first on a
coast-to-coast trip costs ~1M haversines (≈0.5 s). Instead the coarsest rung is computed first
(cheap) and the cell count of finer rungs is predicted from area scaling, n(c) ≈ n(c_max)·(c_max/c)².
Rungs predicted to be far over budget are skipped, and the first plausible one is verified exactly.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass

from domain.geo import LatLon, cumulative_distances_m, haversine_m
from domain.sampling import sample_route

CELL_LADDER_DEG = (0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1.0)
_M_PER_DEG_LAT = 111_195.0


@dataclass(frozen=True, slots=True)
class CorridorGrid:
    cell_deg: float
    buffer_m: float
    cells: tuple[LatLon, ...]  # cell centres, sorted (lat, lon) for determinism


def corridor_buffer_m(origin: LatLon, destination: LatLon) -> float:
    """Corridor half-width: 6 % of the straight-line trip length, clamped to 25–80 km.

    It stays a visible band whether the map shows 100 miles or 2,500, and is never wider than a
    regional weather system needs.
    """
    return min(80_000.0, max(25_000.0, 0.06 * haversine_m(origin, destination)))


def cells_within(
    routes: Sequence[Sequence[LatLon]], cell: float, buffer_m: float
) -> set[tuple[int, int]]:
    out: set[tuple[int, int]] = set()
    step_m = cell * _M_PER_DEG_LAT / 2
    r_lat = math.ceil(buffer_m / (cell * _M_PER_DEG_LAT)) + 1
    for route in routes:
        if not route:
            continue
        for s in sample_route(route, cumulative_distances_m(route), step_m):
            p = s.position
            ci, cj = round(p.lat / cell), round(p.lon / cell)
            r_lon = math.ceil(r_lat / max(0.05, math.cos(math.radians(p.lat))))
            for i in range(ci - r_lat, ci + r_lat + 1):
                for j in range(cj - r_lon, cj + r_lon + 1):
                    if (i, j) in out:
                        continue
                    if haversine_m(p, LatLon(i * cell, j * cell)) <= buffer_m:
                        out.add((i, j))
    return out


def build_corridor(
    routes: Sequence[Sequence[LatLon]], buffer_m: float, max_cells: int
) -> CorridorGrid:
    if max_cells < 1:
        raise ValueError("max_cells must be >= 1")
    coarsest = CELL_LADDER_DEG[-1]
    coarse_cells = cells_within(routes, coarsest, buffer_m)
    cells: set[tuple[int, int]] = coarse_cells
    cell = coarsest
    for cell in CELL_LADDER_DEG:
        if cell == coarsest:
            cells = coarse_cells
        else:
            # Area scaling over-predicts slightly (edge cells); 0.7 keeps borderline rungs in play.
            predicted = len(coarse_cells) * (coarsest / cell) ** 2 * 0.7
            if predicted > max_cells:
                continue
            cells = cells_within(routes, cell, buffer_m)
        if len(cells) <= max_cells:
            break
    else:
        # Even the coarsest rung is too many (continent-scale). Thin it deterministically.
        ordered = sorted(cells)
        stride = math.ceil(len(ordered) / max_cells)
        cells = set(ordered[::stride])
    centres = tuple(LatLon(round(i * cell, 4), round(j * cell, 4)) for i, j in sorted(cells))
    return CorridorGrid(cell_deg=cell, buffer_m=buffer_m, cells=centres)
