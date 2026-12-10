"""Checkpoint sampling along a full-resolution route polyline.

Targets are at 0, I, 2I, … (< D) plus the destination D, so the count is ceil(D / I) + 1 for D > 0.
Each target is located by binary search on the cumulative distance array and then interpolated
inside its segment. Time is O(n) for the cumulative array (built once per route) plus
O(k log n) for k checkpoints. Space is O(n).
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass

from domain.geo import LatLon, point_at

# A distance of 3·I + 1e-6 m should not create a fourth checkpoint 1 µm before the destination.
_EPS = 1e-9


@dataclass(frozen=True, slots=True)
class SamplePoint:
    distance_m: float
    position: LatLon


def checkpoint_distances(total_m: float, interval_m: float) -> list[float]:
    if interval_m <= 0:
        raise ValueError("interval must be positive")
    if total_m <= 0:
        return [0.0]
    n = max(1, math.ceil(total_m / interval_m - _EPS))  # any D > 0 has origin AND destination
    return [k * interval_m for k in range(n)] + [total_m]


def sample_route(
    points: Sequence[LatLon], cum_m: Sequence[float], interval_m: float
) -> list[SamplePoint]:
    if not points:
        raise ValueError("empty route")
    return [
        SamplePoint(d, point_at(points, cum_m, d))
        for d in checkpoint_distances(cum_m[-1], interval_m)
    ]


def stretch_lengths_m(distances: Sequence[float]) -> list[float]:
    """Road length each checkpoint represents (nearest-checkpoint / midpoint attribution).

    Checkpoint i covers [(d[i-1]+d[i])/2, (d[i]+d[i+1])/2], clamped to [0, D]. The stretches
    partition the route exactly, so they sum to D. Every road mile is judged by the closest place
    where we actually know the weather (ADR-009).
    """
    n = len(distances)
    if n == 1:
        return [0.0]
    out = []
    for i in range(n):
        lo = distances[0] if i == 0 else (distances[i - 1] + distances[i]) / 2
        hi = distances[-1] if i == n - 1 else (distances[i] + distances[i + 1]) / 2
        out.append(hi - lo)
    return out
