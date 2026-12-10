"""TripPlan (service dataclasses) → API schemas. All formatting of domain values lives here."""

from __future__ import annotations

from collections import Counter
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from api import schemas as s
from domain.geo import encode_polyline, simplify
from domain.recommendation import CRITERIA, RouteRiskSummary
from domain.risk import (
    GUST_FACTOR,
    LOAD_RULES,
    TABLES,
    Condition,
    Conditions,
    RiskLevel,
)
from domain.units import meters_to_miles
from providers.http import CallLog
from services.trip_planner import (
    EvaluatedCheckpoint,
    EvaluatedRoute,
    TripPlan,
)

DISPLAY_TOLERANCE_M = 25.0
_HOUR = timedelta(hours=1)

_LEVEL_NAMES: dict[RiskLevel, s.RiskLevelName] = {
    RiskLevel.LOW: "low",
    RiskLevel.MODERATE: "moderate",
    RiskLevel.HIGH: "high",
    RiskLevel.SEVERE: "severe",
    RiskLevel.NO_TRAVEL: "no_travel",
}


def level_name(level: RiskLevel | None) -> s.RiskLevelOrUnknown:
    return "unknown" if level is None else _LEVEL_NAMES[level]


def _r(x: float | None, nd: int = 2) -> float | None:
    return None if x is None else round(x, nd)


def _local(t: datetime, tz: str) -> datetime:
    return t.astimezone(ZoneInfo(tz))


def _miles(summary: RouteRiskSummary) -> s.MilesByLevelOut:
    m = summary.miles_by_level
    return s.MilesByLevelOut(
        low=round(m[RiskLevel.LOW], 1),
        moderate=round(m[RiskLevel.MODERATE], 1),
        high=round(m[RiskLevel.HIGH], 1),
        severe=round(m[RiskLevel.SEVERE], 1),
        no_travel=round(m[RiskLevel.NO_TRAVEL], 1),
        unknown=round(summary.unknown_miles, 1),
    )


def _conditions(c: Conditions | None) -> s.ConditionsOut | None:
    if c is None:
        return None
    return s.ConditionsOut(
        wind_mph=_r(c.wind_mph, 1),
        gust_mph=_r(c.gust_mph, 1),
        effective_wind_mph=_r(c.effective_wind_mph, 1),
        rain_in_hr=_r(c.rain_in_hr, 3),
        snow_in_hr=_r(c.snow_in_hr, 3),
    )


def _checkpoint(c: EvaluatedCheckpoint) -> s.CheckpointOut:
    a = c.assessment
    return s.CheckpointOut(
        index=c.index,
        distance_mi=round(meters_to_miles(c.distance_m), 2),
        stretch_mi=round(meters_to_miles(c.stretch_m), 2),
        lat=round(c.position.lat, 5),
        lon=round(c.position.lon, 5),
        eta_utc=c.eta_utc,
        eta_local=_local(c.eta_utc, c.timezone),
        timezone=c.timezone,
        level=level_name(a.level),
        at_least=None if a.at_least is None else _LEVEL_NAMES[a.at_least],
        by_condition=s.ConditionLevelsOut(
            wind=level_name(a.by_condition.get(Condition.WIND)),
            rain=level_name(a.by_condition.get(Condition.RAIN)),
            snow=level_name(a.by_condition.get(Condition.SNOW)),
        ),
        conditions=_conditions(c.conditions),
        reasons=list(a.reasons),
        load_rule_applied=a.load_rule_applied,
        forecast_status=c.forecast_status,
    )


def _stretch_ranges(route: EvaluatedRoute, levels: set[RiskLevel]) -> list[str]:
    """Human-readable mile ranges of consecutive checkpoints at the given levels."""
    out: list[str] = []
    start: float | None = None
    end = 0.0
    for c in route.checkpoints:
        hit = c.assessment.level in levels
        lo = meters_to_miles(c.distance_m - c.stretch_m / 2)
        hi = meters_to_miles(c.distance_m + c.stretch_m / 2)
        if hit and start is None:
            start = max(0.0, lo)
        if hit:
            end = hi
        if not hit and start is not None:
            out.append(f"mi {start:.0f}–{end:.0f}")
            start = None
    if start is not None:
        out.append(f"mi {start:.0f}–{min(end, route.summary.total_miles):.0f}")
    return out


def _route_warnings(route: EvaluatedRoute, general_planner_for_all: bool) -> list[str]:
    w: list[str] = []
    nt = _stretch_ranges(route, {RiskLevel.NO_TRAVEL})
    if nt:
        w.append(f"No Travel conditions at {', '.join(nt)}")
    sev = _stretch_ranges(route, {RiskLevel.SEVERE})
    if sev:
        w.append(f"Severe conditions at {', '.join(sev)}")
    load_hits = sum(1 for c in route.checkpoints if c.assessment.load_rule_applied)
    if load_hits:
        w.append(f"Your load weight raised the risk in high wind at {load_hits} checkpoint(s)")
    statuses = Counter(c.forecast_status for c in route.checkpoints)
    if statuses["beyond_horizon"]:
        w.append(
            f"{statuses['beyond_horizon']} checkpoint(s) are too far ahead for the forecast (shown as Unknown)"
        )
    if statuses["unavailable"]:
        w.append(f"{statuses['unavailable']} checkpoint(s) have no forecast (shown as Unknown)")
    if route.provider_route.provider == "osrm" and not general_planner_for_all:
        # When every route came from the general planner, the trip-level note says it once.
        w.append("General road planner: truck restrictions not checked")
    return w


def _route(
    route: EvaluatedRoute, rank: int, origin_tz: str, general_planner_for_all: bool
) -> s.RouteOut:
    pts = route.provider_route.points
    display = simplify(pts, DISPLAY_TOLERANCE_M)
    lats = [p.lat for p in display]
    lons = [p.lon for p in display]
    last = route.checkpoints[-1]
    return s.RouteOut(
        id=route.id,
        label=route.label,
        provider=route.provider_route.provider,
        geometry=encode_polyline(display, 5),
        bbox=(min(lons), min(lats), max(lons), max(lats)),
        distance_mi=round(route.summary.total_miles, 1),
        driving_s=round(last.driving_s),
        duration_s=round(route.summary.duration_s),
        rest_stops=route.rest_stops,
        arrival_utc=route.arrival_utc,
        arrival_local=_local(route.arrival_utc, last.timezone or origin_tz),
        status=route.summary.status,
        miles=_miles(route.summary),
        average_risk=_r(route.summary.average_risk, 3),
        ranking_average_risk=round(route.summary.ranking_average_risk, 3),
        rank=rank,
        checkpoints=[_checkpoint(c) for c in route.checkpoints],
        warnings=_route_warnings(route, general_planner_for_all),
    )


def _levels(matrix: list[list[RiskLevel | None]]) -> list[list[int | None]]:
    return [[None if v is None else int(v) for v in row] for row in matrix]


def present_plan(
    plan: TripPlan,
    log: CallLog,
    weather_provider: str,
    browser: s.BrowserForecastsIn | None = None,
) -> s.TripPlanOut:
    """`browser`: the download report when the browser fetched the forecasts (ADR-024); its
    requests are counted with the server's so the budget report covers the whole search."""
    req = plan.request
    order = plan.ranking.order if plan.ranking else tuple(range(len(plan.routes)))
    ids = [r.id for r in plan.routes]
    all_general = all(r.provider_route.provider == "osrm" for r in plan.routes)
    routes = [
        _route(r, order.index(i) + 1, plan.origin_timezone, all_general)
        for i, r in enumerate(plan.routes)
    ]

    if plan.ranking is None:
        rec = s.RecommendationOut(
            route_id=None,
            decided_by=None,
            status="unavailable",
            all_unsafe=False,
            eliminations=[],
            departure_suggestion=None,
            searched_delay_hours=0,
        )
    else:
        winner = plan.routes[plan.ranking.order[0]]
        sug = plan.suggestion
        rec = s.RecommendationOut(
            route_id=winner.id,
            decided_by=plan.ranking.winner_decided_by,
            status=winner.summary.status.value,
            all_unsafe=winner.summary.status.value == "unsafe",
            eliminations=[
                s.EliminationOut(
                    route_id=ids[e.route_index],
                    criterion=e.criterion,
                    value=round(e.value, 3),
                    best_value=round(e.best_value, 3),
                )
                for e in plan.ranking.eliminations
            ],
            departure_suggestion=None
            if sug is None
            else s.DepartureSuggestionOut(
                delay_hours=sug.delay_hours,
                departure_utc=plan.departure_utc + (sug.delay_hours * _HOUR),
                departure_local=_local(
                    plan.departure_utc + sug.delay_hours * _HOUR, plan.origin_timezone
                ),
                route_id=ids[sug.route_index],
                status=sug.summary.status,
                miles=_miles(sug.summary),
            ),
            searched_delay_hours=48 if winner.summary.status.value == "unsafe" else 0,
        )

    hm = plan.heatmap
    log_calls = list(log.calls)
    by_provider = Counter(c.provider for c in log_calls)
    weather_locations = sum(c.locations for c in log_calls if c.provider == weather_provider)
    total, failed = len(log_calls), sum(1 for c in log_calls if not c.ok)
    cache_hits = log.cache_hits.get("forecast", 0)
    timings = dict(plan.timings_ms)
    if browser is not None:
        total += browser.requests
        failed += browser.failed
        if browser.requests:
            by_provider[weather_provider] += browser.requests
        cache_hits = browser.cache_hits
        weather_locations += max(plan.forecast.unique_points - browser.cache_hits, 0)
        timings["weather_browser"] = round(browser.elapsed_ms, 1)
        timings["total"] = round(timings.get("total", 0) + browser.elapsed_ms, 1)
    return s.TripPlanOut(
        origin=s.PlaceOut(label=req.origin_label, lat=req.origin.lat, lon=req.origin.lon),
        destination=s.PlaceOut(
            label=req.destination_label, lat=req.destination.lat, lon=req.destination.lon
        ),
        origin_timezone=plan.origin_timezone,
        departure_utc=plan.departure_utc,
        departure_local=_local(plan.departure_utc, plan.origin_timezone),
        load_lb=req.load_lb,
        interval_mi=req.interval_mi,
        hours_of_service=req.hours_of_service,
        routes=routes,
        recommendation=rec,
        heatmap=s.HeatmapOut(
            start_utc=hm.start_utc,
            hours=len(hm.combined[0]) - 1 if hm.combined else 0,
            cell_deg=hm.corridor.cell_deg,
            cells=[(c.lat, c.lon) for c in hm.corridor.cells],
            combined=_levels(hm.combined),
            wind=_levels(hm.wind),
            rain=_levels(hm.rain),
            snow=_levels(hm.snow),
            wind_mph=hm.wind_mph,
            rain_in_hr=hm.rain_in_hr,
            snow_in_hr=hm.snow_in_hr,
        ),
        meta=s.MetaOut(
            timings_ms=timings,
            weather_lattice_deg=plan.weather_lattice_deg,
            external_calls=s.ExternalCallsOut(
                total=total,
                failed=failed,
                by_provider=dict(by_provider),
                weather_locations_requested=weather_locations,
                weather_points_before_dedup=plan.forecast.requested_points,
                weather_points_after_dedup=plan.forecast.unique_points,
                weather_cache_hits=cache_hits,
                routes_from_cache=plan.route_set.from_cache,
            ),
            routing_provider=plan.route_set.provider,
            weather_provider=weather_provider,
            weather_downloaded_by="browser" if browser is not None else "server",
            warnings=plan.warnings,
            generated_at=datetime.now(UTC),
        ),
    )


def present_rules() -> s.RulesOut:
    return s.RulesOut(
        levels=list(_LEVEL_NAMES.values()),
        tables=[
            s.BandTableOut(
                condition=t.condition,
                unit=t.unit,
                boundaries=[
                    s.BoundaryOut(value=b.value, inclusive=b.inclusive) for b in t.boundaries
                ],
            )
            for t in TABLES
        ],
        load_rules=[
            s.LoadRuleOut(
                description=r.describe(),
                wind_min_mph=r.wind_min_mph,
                wind_max_mph=r.wind_max_mph,
                load_over_lb=r.load_over_lb,
                result=_LEVEL_NAMES[r.result],
            )
            for r in LOAD_RULES
        ],
        gust_factor=GUST_FACTOR,
        criteria=[
            s.CriterionOut(key=c.key, label=c.label, tolerance=c.tolerance) for c in CRITERIA
        ],
    )
