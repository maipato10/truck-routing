"""Orchestrates one search: validated request in, fully evaluated TripPlan out.

I/O (routing, forecasts) happens here. Every decision is delegated to the pure `domain` package.
"""

from __future__ import annotations

import logging
import re
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from typing import Literal
from zoneinfo import ZoneInfo

from timezonefinder import TimezoneFinder

from domain import eta as eta_mod
from domain.corridor import CorridorGrid, build_corridor, corridor_buffer_m
from domain.forecast_match import HourlySeries, floor_hour, match
from domain.geo import LatLon, cumulative_distances_m
from domain.recommendation import (
    DepartureSuggestion,
    Ranking,
    RouteRiskSummary,
    RouteStatus,
    find_clearing_delay,
    rank,
    summarize,
)
from domain.risk import Assessment, Condition, Conditions, RiskLevel, assess
from domain.sampling import SamplePoint, sample_route, stretch_lengths_m
from domain.units import miles_to_meters
from providers.base import ProviderRoute, TruckProfile
from providers.http import CallLog
from services.forecasts import ForecastBatch, choose_lattice, fetch_forecasts, snap
from services.registry import providers
from services.routes import RouteSet, plan_routes

logger = logging.getLogger(__name__)

TRACTOR_TRAILER_TARE_LB = 35_000  # typical empty 5-axle tractor + 53' dry van
HEATMAP_HOURS = 48
# Weather location budget per cold search (Open-Meteo free tier: 600 locations/min).
HEATMAP_MAX_CELLS = 220
CHECKPOINT_LOCATION_BUDGET = 280
ROUTE_IDS = ("A", "B", "C")


@dataclass(frozen=True)
class TripRequest:
    origin: LatLon
    origin_label: str
    destination: LatLon
    destination_label: str
    departure_local: datetime  # naive wall-clock time at the origin
    load_lb: float
    interval_mi: int
    hours_of_service: bool


ForecastStatus = Literal["ok", "beyond_horizon", "unavailable"]


@dataclass(frozen=True)
class EvaluatedCheckpoint:
    index: int
    distance_m: float
    stretch_m: float
    position: LatLon
    forecast_key: LatLon  # lattice point whose forecast is used
    driving_s: float
    eta_utc: datetime
    timezone: str
    conditions: Conditions | None
    assessment: Assessment
    forecast_status: ForecastStatus


@dataclass(frozen=True)
class EvaluatedRoute:
    id: str
    provider_route: ProviderRoute
    checkpoints: list[EvaluatedCheckpoint]
    summary: RouteRiskSummary
    arrival_utc: datetime
    rest_stops: int
    label: str


@dataclass(frozen=True)
class HeatmapGrid:
    corridor: CorridorGrid
    start_utc: datetime
    # [cell][hour] → level (None = unknown); per layer
    combined: list[list[RiskLevel | None]]
    wind: list[list[RiskLevel | None]]
    rain: list[list[RiskLevel | None]]
    snow: list[list[RiskLevel | None]]
    wind_mph: list[list[float | None]]  # effective wind
    rain_in_hr: list[list[float | None]]
    snow_in_hr: list[list[float | None]]


@dataclass
class TripPlan:
    request: TripRequest
    weather_lattice_deg: float
    departure_utc: datetime
    origin_timezone: str
    routes: list[EvaluatedRoute]
    ranking: Ranking | None  # None when no route could be assessed at all
    suggestion: DepartureSuggestion | None
    heatmap: HeatmapGrid
    route_set: RouteSet
    forecast: ForecastBatch
    timings_ms: dict[str, float] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)


@lru_cache(maxsize=1)
def _tz_finder() -> TimezoneFinder:
    return TimezoneFinder(in_memory=True)


@lru_cache(maxsize=20_000)
def _tz_name_cached(lat: float, lon: float) -> str:
    return _tz_finder().timezone_at(lng=lon, lat=lat) or "UTC"


def timezone_at(p: LatLon) -> str:
    """IANA zone at a point. Cached on a ~1 km lattice: zone borders are not that precise anyway."""
    return _tz_name_cached(round(p.lat, 2), round(p.lon, 2))


def departure_to_utc(local: datetime, tz_name: str) -> datetime:
    """Interpret a wall-clock time in the origin's zone (fold=0 on DST overlaps)."""
    return local.replace(tzinfo=ZoneInfo(tz_name)).astimezone(UTC)


_DIRECTION = re.compile(r"\s+(North|South|East|West|N|S|E|W)$", re.IGNORECASE)


def route_label(roads: tuple[str, ...]) -> str:
    names: list[str] = []
    for r in roads:
        n = _DIRECTION.sub("", r.split(";")[0].strip())
        n = re.sub(r"^(I|US|SR)\s+(\d)", r"\1-\2", n)
        if n and n not in names:
            names.append(n)
    return " · ".join(names[:2]) if names else "Unnamed roads"


def _assess_at(
    series: HourlySeries | None, t: datetime, load_lb: float, batch_failed: bool
) -> tuple[Conditions | None, Assessment, ForecastStatus]:
    status: ForecastStatus
    if series is None:
        status = "unavailable"
        conditions = None
    else:
        conditions = match(series, t)
        status = "ok" if conditions is not None else "beyond_horizon"
    if conditions is None:
        reason = (
            "Beyond the forecast horizon"
            if status == "beyond_horizon"
            else "Weather service unavailable"
            if batch_failed
            else "No forecast for this location"
        )
        missing = Conditions(None, None, None, None)
        a = assess(missing, load_lb)
        return None, Assessment(None, a.by_condition, (reason,), False), status
    return conditions, assess(conditions, load_lb), status


@dataclass(frozen=True)
class _Sampled:
    route: ProviderRoute
    cum_m: list[float]
    samples: list[SamplePoint]


def _sample(pr: ProviderRoute, interval_mi: int) -> _Sampled:
    cum_m = cumulative_distances_m(pr.points)
    return _Sampled(pr, cum_m, sample_route(pr.points, cum_m, miles_to_meters(interval_mi)))


def _evaluate_route(
    route_id: str,
    sampled: _Sampled,
    req: TripRequest,
    departure_utc: datetime,
    batch: ForecastBatch,
    lattice: float,
) -> EvaluatedRoute:
    pr, cum_m, samples = sampled.route, sampled.cum_m, sampled.samples
    cum_s = eta_mod.cumulative_seconds(pr.segment_durations_s)
    stretches = stretch_lengths_m([s.distance_m for s in samples])
    failed = bool(batch.errors)
    checkpoints: list[EvaluatedCheckpoint] = []
    for i, (s, stretch) in enumerate(zip(samples, stretches, strict=True)):
        driving = eta_mod.driving_seconds_at(cum_m, cum_s, s.distance_m)
        t = eta_mod.eta(departure_utc, driving, req.hours_of_service)
        key = snap(s.position, lattice)
        conditions, assessment, status = _assess_at(batch.get(key), t, req.load_lb, failed)
        checkpoints.append(
            EvaluatedCheckpoint(
                i,
                s.distance_m,
                stretch,
                s.position,
                key,
                driving,
                t,
                timezone_at(s.position),
                conditions,
                assessment,
                status,
            )
        )
    total_driving = cum_s[-1]
    arrival = eta_mod.eta(departure_utc, total_driving, req.hours_of_service)
    summary = summarize(
        [c.assessment.level for c in checkpoints],
        stretches,
        (arrival - departure_utc).total_seconds(),
    )
    rests = (
        int((total_driving - 1e-9) // eta_mod.MAX_DRIVING_PER_SHIFT_S)
        if req.hours_of_service and total_driving > 0
        else 0
    )
    return EvaluatedRoute(
        route_id, pr, checkpoints, summary, arrival, rests, route_label(pr.major_roads)
    )


def _summaries_with_delay(
    routes: list[EvaluatedRoute], req: TripRequest, batch: ForecastBatch, delay_h: int
) -> list[RouteRiskSummary]:
    """Re-score every route as if departing `delay_h` later, using forecasts already fetched."""
    shift = timedelta(hours=delay_h)
    out = []
    for r in routes:
        levels = [
            _assess_at(batch.get(c.forecast_key), c.eta_utc + shift, req.load_lb, False)[1].level
            for c in r.checkpoints
        ]
        out.append(summarize(levels, [c.stretch_m for c in r.checkpoints], r.summary.duration_s))
    return out


LevelRow = list[RiskLevel | None]
ValueRow = list[float | None]


def _heatmap(
    corridor: CorridorGrid, start: datetime, batch: ForecastBatch, load_lb: float
) -> HeatmapGrid:
    """Assess every cell at every hour 0..48. Identical inputs are assessed once (memo)."""
    grid = HeatmapGrid(corridor, start, [], [], [], [], [], [], [])
    memo: dict[tuple[float | None, ...], Assessment] = {}
    hours = range(HEATMAP_HOURS + 1)
    for cell in corridor.cells:
        series = batch.get(cell)
        combined: LevelRow = []
        wind: LevelRow = []
        rain: LevelRow = []
        snow: LevelRow = []
        wind_v: ValueRow = []
        rain_v: ValueRow = []
        snow_v: ValueRow = []
        for h in hours:
            c = match(series, start + timedelta(hours=h)) if series is not None else None
            if c is None:
                for level_row in (combined, wind, rain, snow):
                    level_row.append(None)
                for value_row in (wind_v, rain_v, snow_v):
                    value_row.append(None)
                continue
            key = (c.wind_mph, c.gust_mph, c.rain_in_hr, c.snow_in_hr)
            a = memo.get(key)
            if a is None:
                a = memo[key] = assess(c, load_lb)
            combined.append(a.level)
            wind.append(a.by_condition[Condition.WIND])
            rain.append(a.by_condition[Condition.RAIN])
            snow.append(a.by_condition[Condition.SNOW])
            ew = c.effective_wind_mph
            wind_v.append(None if ew is None else round(ew, 1))
            rain_v.append(None if c.rain_in_hr is None else round(c.rain_in_hr, 2))
            snow_v.append(None if c.snow_in_hr is None else round(c.snow_in_hr, 2))
        grid.combined.append(combined)
        grid.wind.append(wind)
        grid.rain.append(rain)
        grid.snow.append(snow)
        grid.wind_mph.append(wind_v)
        grid.rain_in_hr.append(rain_v)
        grid.snow_in_hr.append(snow_v)
    return grid


@dataclass(frozen=True)
class _Prepared:
    """Everything decided before any weather is read: routes, checkpoints and weather points."""

    route_set: RouteSet
    sampled: list[_Sampled]
    lattice: float
    corridor: CorridorGrid
    keys: list[LatLon]  # lattice points to forecast; duplicates expected
    departure_utc: datetime
    origin_tz: str


def _prepare(req: TripRequest) -> _Prepared:
    p = providers()
    origin_tz = timezone_at(req.origin)
    departure_utc = departure_to_utc(req.departure_local, origin_tz)
    truck = TruckProfile(gross_weight_lb=TRACTOR_TRAILER_TARE_LB + req.load_lb)
    route_set = plan_routes(p.routing, req.origin, req.destination, truck)
    # Weather: every checkpoint of every route + every corridor cell, in ONE deduplicated batch.
    sampled = [_sample(r, req.interval_mi) for r in route_set.routes]
    positions = [s.position for sr in sampled for s in sr.samples]
    lattice = choose_lattice(positions, CHECKPOINT_LOCATION_BUDGET)
    corridor = build_corridor(
        [r.points for r in route_set.routes],
        corridor_buffer_m(req.origin, req.destination),
        HEATMAP_MAX_CELLS,
    )
    keys = [snap(pos, lattice) for pos in positions] + list(corridor.cells)
    return _Prepared(route_set, sampled, lattice, corridor, keys, departure_utc, origin_tz)


# One search makes two calls (ADR-024): /weather-needs, then /plan with the browser's forecasts. Both
# need the same routes, checkpoints and corridor; on a small free server preparing them takes seconds.
# The second call reuses the first one's work for a few minutes, in this process only.
PREPARED_TTL_S = 300
PREPARED_MAX = 8
_prepared: OrderedDict[tuple[object, ...], tuple[float, _Prepared]] = OrderedDict()
_prepared_lock = threading.Lock()


def _prepared_key(req: TripRequest) -> tuple[object, ...]:
    # Everything _prepare reads; labels and hours_of_service do not change it.
    return (
        id(providers()),
        req.origin,
        req.destination,
        req.departure_local,
        req.load_lb,
        req.interval_mi,
    )


def _prepare_reused(req: TripRequest) -> _Prepared:
    key, now = _prepared_key(req), time.monotonic()
    with _prepared_lock:
        hit = _prepared.get(key)
        if hit and now - hit[0] < PREPARED_TTL_S:
            _prepared.move_to_end(key)
            # The routes were not fetched for this call.
            return replace(hit[1], route_set=replace(hit[1].route_set, from_cache=True))
    prep = _prepare(req)
    with _prepared_lock:
        _prepared[key] = (now, prep)
        while len(_prepared) > PREPARED_MAX:
            _prepared.popitem(last=False)
    return prep


def clear_prepared() -> None:
    with _prepared_lock:
        _prepared.clear()


@dataclass(frozen=True)
class WeatherNeeds:
    """What the browser must download when it fetches the weather itself (ADR-024)."""

    points: list[LatLon]  # unique lattice points
    start_utc: datetime  # first hour needed (on the hour)
    hours: int  # number of hourly values needed from start_utc


def weather_needs(req: TripRequest) -> WeatherNeeds:
    """The hours cover departure − 1 h to the latest arrival + the 48 h delay search + 2 h."""
    prep = _prepare_reused(req)
    latest = max(
        eta_mod.eta(
            prep.departure_utc,
            eta_mod.cumulative_seconds(sr.route.segment_durations_s)[-1],
            req.hours_of_service,
        )
        for sr in prep.sampled
    )
    start = floor_hour(prep.departure_utc) - timedelta(hours=1)
    end = latest + timedelta(hours=HEATMAP_HOURS + 2)
    hours = int((end - start) / timedelta(hours=1)) + 1
    return WeatherNeeds(list(dict.fromkeys(prep.keys)), start, hours)


def plan_trip(req: TripRequest, log: CallLog, supplied: ForecastBatch | None = None) -> TripPlan:
    """`supplied`: forecasts the browser downloaded (ADR-024). Without it, the server fetches."""
    t0 = time.perf_counter()
    prep = _prepare_reused(req)
    route_set, sampled, lattice, corridor = (
        prep.route_set,
        prep.sampled,
        prep.lattice,
        prep.corridor,
    )
    departure_utc, origin_tz = prep.departure_utc, prep.origin_tz
    t_routes = time.perf_counter()
    if supplied is None:
        batch = fetch_forecasts(providers().weather, prep.keys, log)
    else:
        batch = supplied
        unique = list(dict.fromkeys(prep.keys))
        batch.requested_points, batch.unique_points = len(prep.keys), len(unique)
        # Points the browser did not send are unavailable (Unknown), never guessed.
        batch.series = {k: batch.series.get(k) for k in unique}
    t_weather = time.perf_counter()

    routes = [
        _evaluate_route(ROUTE_IDS[i], sr, req, departure_utc, batch, lattice)
        for i, sr in enumerate(sampled)
    ]
    any_known = any(c.assessment.level is not None for r in routes for c in r.checkpoints)
    ranking = rank([r.summary for r in routes]) if any_known else None
    suggestion = None
    if ranking and routes[ranking.order[0]].summary.status is RouteStatus.UNSAFE:
        suggestion = find_clearing_delay(
            lambda h: _summaries_with_delay(routes, req, batch, h), HEATMAP_HOURS
        )
    heatmap = _heatmap(corridor, floor_hour(departure_utc), batch, req.load_lb)
    t_done = time.perf_counter()

    warnings = list(route_set.notes)
    if batch.errors:
        failed = sum(1 for s in batch.series.values() if s is None)
        logger.warning("weather fetch errors: %s", "; ".join(batch.errors))
        warnings.append(
            f"The weather could not be loaded for {failed} of {batch.unique_points} places along "
            "the routes. Those checkpoints are shown as Unknown, never as Low."
        )
    if not any_known:
        warnings.append("No weather could be loaded, so no route can be recommended as safe.")

    return TripPlan(
        request=req,
        weather_lattice_deg=lattice,
        departure_utc=departure_utc,
        origin_timezone=origin_tz,
        routes=routes,
        ranking=ranking,
        suggestion=suggestion,
        heatmap=heatmap,
        route_set=route_set,
        forecast=batch,
        timings_ms={
            "routing": round((t_routes - t0) * 1000, 1),
            "weather": round((t_weather - t_routes) * 1000, 1),
            "compute": round((t_done - t_weather) * 1000, 1),
            "total": round((t_done - t0) * 1000, 1),
        },
        warnings=warnings,
    )
