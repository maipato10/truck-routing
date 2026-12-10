"""Forecast retrieval: snap to a lattice, deduplicate, read the cache, then batch and parallelise the misses.

Budget levers (measured in docs/PERFORMANCE.md):
1. Snap every query point to a lattice that is a multiple of 0.1° (0.1° ≈ 11 km, finer than
   GFS's 13 km grid). Checkpoints of overlapping routes and heatmap cells then collapse onto
   shared keys. The planner picks the finest lattice that keeps the location count in budget
   (`choose_lattice`), because Open-Meteo's free tier counts every location as one call
   (600 per minute, 10,000 per day).
2. Cache one 8-day hourly series per lattice point for 30 minutes. The series covers every ETA and
   heatmap hour, so changing departure time, interval or load re-uses it.
3. Fetch the misses in chunks of 100 locations per request (Open-Meteo multi-location), with
   up to 4 requests in flight.
A failed chunk marks only its own points as unavailable (shown as Unknown). It never fails the trip.
"""

from __future__ import annotations

import logging
from collections.abc import Iterable, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field

from django.core.cache import cache

from domain.forecast_match import HourlySeries
from domain.geo import LatLon
from providers.base import ProviderError, WeatherProvider
from providers.http import CallLog

logger = logging.getLogger(__name__)

LATTICE_LADDER_DEG = (0.1, 0.2, 0.3, 0.4, 0.5)
CACHE_TTL_S = 30 * 60
CHUNK_SIZE = 100
MAX_PARALLEL = 4
_CACHE_VERSION = "v1"


def snap(p: LatLon, lattice_deg: float) -> LatLon:
    return LatLon(
        round(round(p.lat / lattice_deg) * lattice_deg, 4),
        round(round(p.lon / lattice_deg) * lattice_deg, 4),
    )


def choose_lattice(points: Iterable[LatLon], budget: int) -> float:
    """Finest lattice whose deduplicated point count fits the budget. O(L · n), L = 5 rungs."""
    pts = list(points)
    for deg in LATTICE_LADDER_DEG:
        if len({snap(p, deg) for p in pts}) <= budget:
            return deg
    return LATTICE_LADDER_DEG[-1]


def _key(provider: str, p: LatLon) -> str:
    return f"wx:{_CACHE_VERSION}:{provider}:{p.lat:.2f}:{p.lon:.2f}"


@dataclass
class ForecastBatch:
    series: dict[LatLon, HourlySeries | None] = field(default_factory=dict)
    errors: list[str] = field(default_factory=list)
    requested_points: int = 0  # before dedup (for the API budget report)
    unique_points: int = 0
    fetched_points: int = 0

    def get(self, key: LatLon) -> HourlySeries | None:
        return self.series.get(key)


def fetch_forecasts(
    provider: WeatherProvider, keys_in: Iterable[LatLon], log: CallLog | None
) -> ForecastBatch:
    """`keys_in` are lattice points (already snapped by the caller); duplicates are expected."""
    raw = list(keys_in)
    unique = list(dict.fromkeys(raw))
    batch = ForecastBatch(requested_points=len(raw), unique_points=len(unique))

    keys = {p: _key(provider.name, p) for p in unique}
    cached: dict[str, HourlySeries] = cache.get_many(list(keys.values()))
    misses = [p for p in unique if keys[p] not in cached]
    for p in unique:
        if keys[p] in cached:
            batch.series[p] = cached[keys[p]]
    if log:
        log.hit("forecast", len(unique) - len(misses))
        log.miss("forecast", len(misses))

    chunks = [misses[i : i + CHUNK_SIZE] for i in range(0, len(misses), CHUNK_SIZE)]

    def run(chunk: Sequence[LatLon]) -> tuple[Sequence[LatLon], list[HourlySeries | None] | str]:
        try:
            return chunk, provider.hourly(chunk, log)
        except ProviderError as exc:
            logger.warning("forecast chunk failed: %s", exc)
            return chunk, f"{exc.provider} {exc.kind.value}"

    to_cache: dict[str, HourlySeries] = {}
    if chunks:
        with ThreadPoolExecutor(max_workers=min(MAX_PARALLEL, len(chunks))) as pool:
            for chunk, result in pool.map(run, chunks):
                if isinstance(result, str):
                    batch.errors.append(result)
                    batch.series.update(dict.fromkeys(chunk))
                    continue
                batch.fetched_points += len(chunk)
                for p, s in zip(chunk, result, strict=True):
                    batch.series[p] = s
                    if s is not None:
                        to_cache[keys[p]] = s
    if to_cache:
        cache.set_many(to_cache, CACHE_TTL_S)
    batch.errors = sorted(set(batch.errors))
    return batch
