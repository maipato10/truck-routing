"""Route similarity: the fraction of one route's length that lies within a tolerance of another.

overlap(A, B) = share of A's resampled points that have a point of B within `tolerance_m`.
similarity(A, B) = max(overlap(A, B), overlap(B, A)).

The max makes the test strict. A route that is the fastest route plus a small loop is mostly
contained in it and so counts as similar, even though the loop lowers overlap(B, A). Alternatives
considered (ADR-012): Hausdorff distance, which is dominated by a single far point, so two routes
sharing 95 % of their miles but differing for 10 miles look "distinct"; and discrete Fréchet,
which is O(n·m) and answers "same order of travel", not "same roads". Overlap measures what matters
to a driver: shared weather exposure.

Implementation: B's points go into a uniform lat/lon grid hash. Each point of A checks only the
cells around it. O(n + m) expected time and O(m) space.
"""

from __future__ import annotations

import math
from collections import defaultdict
from collections.abc import Sequence

from domain.geo import LatLon, cumulative_distances_m, haversine_m
from domain.sampling import sample_route

DEFAULT_TOLERANCE_M = 500.0
DEFAULT_STEP_M = 250.0
_M_PER_DEG_LAT = 111_195.0


def resample(points: Sequence[LatLon], step_m: float) -> list[LatLon]:
    return [s.position for s in sample_route(points, cumulative_distances_m(points), step_m)]


class _GridIndex:
    def __init__(self, points: Sequence[LatLon], cell_deg: float) -> None:
        self.cell = cell_deg
        self.buckets: dict[tuple[int, int], list[LatLon]] = defaultdict(list)
        for p in points:
            self.buckets[self._key(p)].append(p)

    def _key(self, p: LatLon) -> tuple[int, int]:
        return math.floor(p.lat / self.cell), math.floor(p.lon / self.cell)

    def any_within(self, p: LatLon, radius_m: float) -> bool:
        ki, kj = self._key(p)
        # Longitude cells are narrower in metres away from the equator: widen the search.
        span_j = math.ceil(1 / max(0.05, math.cos(math.radians(p.lat))))
        for di in (-1, 0, 1):
            for dj in range(-span_j, span_j + 1):
                for q in self.buckets.get((ki + di, kj + dj), ()):
                    if haversine_m(p, q) <= radius_m:
                        return True
        return False


def overlap(
    a: Sequence[LatLon], b: Sequence[LatLon], tolerance_m: float = DEFAULT_TOLERANCE_M
) -> float:
    if not a or not b:
        return 0.0
    index = _GridIndex(b, tolerance_m / _M_PER_DEG_LAT)
    hits = sum(1 for p in a if index.any_within(p, tolerance_m))
    return hits / len(a)


def similarity(
    a: Sequence[LatLon],
    b: Sequence[LatLon],
    tolerance_m: float = DEFAULT_TOLERANCE_M,
    step_m: float = DEFAULT_STEP_M,
) -> float:
    """0 = no shared road, 1 = identical. Inputs are full polylines (resampled here)."""
    ra, rb = resample(a, step_m), resample(b, step_m)
    return max(overlap(ra, rb, tolerance_m), overlap(rb, ra, tolerance_m))
