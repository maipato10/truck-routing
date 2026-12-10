"""ETA along a route: per-segment driving time from the router, plus optional hours-of-service rests.

The router gives a duration per segment (OSRM annotations) or per maneuver (Valhalla). Maneuver time
is spread over the maneuver's segments in proportion to their length. This keeps urban crawl and
interstate speeds where they belong, instead of one average speed for the whole trip.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from domain.geo import value_at

HOUR = 3600.0

# FMCSA property-carrying hours of service (49 CFR 395.3), simplified to an uninterrupted trip:
MAX_DRIVING_PER_SHIFT_S = 11 * HOUR  # 11-hour driving limit
BREAK_AFTER_DRIVING_S = 8 * HOUR  # a 30-minute break is required after 8 h of driving
BREAK_S = 0.5 * HOUR
REST_S = 10 * HOUR  # 10 consecutive hours off duty


@dataclass(frozen=True, slots=True)
class Maneuver:
    begin_index: int
    end_index: int
    duration_s: float


def segment_durations_from_maneuvers(
    cum_m: Sequence[float], maneuvers: Sequence[Maneuver]
) -> list[float]:
    """Spread each maneuver's time over its polyline segments in proportion to segment length.

    A zero-length maneuver with nonzero time (e.g. a ferry wait at one vertex) gets its time on its
    first segment, so total time is preserved.
    """
    n_seg = max(0, len(cum_m) - 1)
    out = [0.0] * n_seg
    for m in maneuvers:
        lo, hi = max(0, m.begin_index), min(n_seg, m.end_index)
        if hi <= lo:
            if lo < n_seg:
                out[lo] += m.duration_s
            continue
        length = cum_m[hi] - cum_m[lo]
        for i in range(lo, hi):
            seg = cum_m[i + 1] - cum_m[i]
            out[i] += m.duration_s * (seg / length if length > 0 else 1 / (hi - lo))
    return out


def cumulative_seconds(segment_durations: Sequence[float]) -> list[float]:
    cum = [0.0] * (len(segment_durations) + 1)
    for i, d in enumerate(segment_durations):
        cum[i + 1] = cum[i] + max(0.0, d)
    return cum


def driving_seconds_at(cum_m: Sequence[float], cum_s: Sequence[float], distance_m: float) -> float:
    return value_at(cum_m, cum_s, distance_m)


def elapsed_with_hos(driving_s: float) -> float:
    """Wall-clock time after `driving_s` of driving for a solo driver following HOS.

    Each shift is 8 h driving, a 30 min break, 3 h driving, then 10 h off. Arriving exactly at a limit
    counts as arriving before the rest. The 14-hour window is never binding here (11.5 h on duty)
    and the 70 h / 8-day cycle is out of scope (ADR-011).
    """
    if driving_s <= 0:
        return 0.0
    full_shifts = int((driving_s - 1e-9) // MAX_DRIVING_PER_SHIFT_S)
    in_shift = driving_s - full_shifts * MAX_DRIVING_PER_SHIFT_S
    breaks = full_shifts + (1 if in_shift > BREAK_AFTER_DRIVING_S else 0)
    return driving_s + full_shifts * REST_S + breaks * BREAK_S


def eta(departure_utc: datetime, driving_s: float, hours_of_service: bool) -> datetime:
    elapsed = elapsed_with_hos(driving_s) if hours_of_service else driving_s
    return departure_utc + timedelta(seconds=elapsed)
