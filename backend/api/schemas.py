"""API contract. The OpenAPI schema generated from these models is the single source of the
frontend's TypeScript types (`npm run gen:api`). Do not hand-copy these into the frontend."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from ninja import Field, Schema
from pydantic import field_validator

from domain.recommendation import CriterionKey, RouteStatus
from domain.risk import Condition
from services.trip_planner import ForecastStatus

RiskLevelName = Literal["low", "moderate", "high", "severe", "no_travel"]
RiskLevelOrUnknown = Literal["low", "moderate", "high", "severe", "no_travel", "unknown"]
__all__ = ["CriterionKey", "RouteStatus"]


# ---------- input ----------


class PlaceIn(Schema):
    label: str = Field(..., min_length=1, max_length=200)
    lat: float = Field(..., ge=-90, le=90)
    lon: float = Field(..., ge=-180, le=180)


class TripRequestIn(Schema):
    origin: PlaceIn
    destination: PlaceIn
    departure_local: datetime = Field(
        ...,
        description="Wall-clock departure time at the origin, without offset (e.g. 2026-12-10T14:00).",
    )
    load_lb: float = Field(..., ge=0, le=80_000, description="Cargo weight in pounds.")
    interval_mi: Literal[10, 25, 50] = 25
    hours_of_service: bool = Field(False, description="Insert FMCSA rest breaks into ETAs.")
    forecasts: BrowserForecastsIn | None = Field(
        None, description="Forecasts downloaded by the browser (see /trips/weather-needs)."
    )

    @field_validator("departure_local")
    @classmethod
    def strip_offset(cls, v: datetime) -> datetime:
        # The time is local to the origin by definition; ignore any offset the client sent.
        return v.replace(tzinfo=None, second=0, microsecond=0)


MAX_BROWSER_POINTS = 1_000
MAX_BROWSER_HOURS = 8 * 24


class BrowserSeriesIn(Schema):
    """One location's hourly forecast as the browser downloaded it from Open-Meteo (ADR-024).
    Units as the server would request them: mph and inches per hour (rain + showers)."""

    lat: float = Field(..., ge=-90, le=90)
    lon: float = Field(..., ge=-180, le=180)
    start_unix: int = Field(..., description="UTC time of the first value, on the hour.")
    wind_mph: list[float | None] = Field(..., max_length=MAX_BROWSER_HOURS)
    gust_mph: list[float | None] = Field(..., max_length=MAX_BROWSER_HOURS)
    rain_in_hr: list[float | None] = Field(..., max_length=MAX_BROWSER_HOURS)
    snow_in_hr: list[float | None] = Field(..., max_length=MAX_BROWSER_HOURS)


class BrowserForecastsIn(Schema):
    series: list[BrowserSeriesIn] = Field(..., max_length=MAX_BROWSER_POINTS)
    requests: int = Field(0, ge=0, le=1_000, description="Requests the browser made.")
    failed: int = Field(0, ge=0, le=1_000, description="Of those, how many failed.")
    cache_hits: int = Field(0, ge=0, le=MAX_BROWSER_POINTS)
    elapsed_ms: float = Field(0, ge=0, le=600_000)


class WeatherNeedsOut(Schema):
    fetch_in_browser: bool = Field(
        description="False: skip the download and call /trips/plan without forecasts."
    )
    source_url: str = Field(description="Open-Meteo base URL to download from.")
    points: list[tuple[float, float]] = Field(description="(lat, lon) lattice points.")
    start_unix: int
    hours: int


class GeocodeQuery(Schema):
    q: str = Field(..., min_length=2, max_length=120)
    limit: int = Field(5, ge=1, le=10)


# ---------- output ----------


class PlaceOut(Schema):
    label: str
    lat: float
    lon: float


class ConditionsOut(Schema):
    wind_mph: float | None
    gust_mph: float | None
    effective_wind_mph: float | None = Field(
        description="max(sustained, gust / 1.45): the value the wind thresholds are applied to."
    )
    rain_in_hr: float | None
    snow_in_hr: float | None


class ConditionLevelsOut(Schema):
    wind: RiskLevelOrUnknown
    rain: RiskLevelOrUnknown
    snow: RiskLevelOrUnknown


class CheckpointOut(Schema):
    index: int
    distance_mi: float
    stretch_mi: float = Field(description="Road length this checkpoint's risk is applied to.")
    lat: float
    lon: float
    eta_utc: datetime
    eta_local: datetime = Field(description="ETA with the checkpoint's own UTC offset.")
    timezone: str
    level: RiskLevelOrUnknown
    at_least: RiskLevelName | None = Field(
        description="When level is unknown: the lowest level the known inputs already imply."
    )
    by_condition: ConditionLevelsOut
    conditions: ConditionsOut | None
    reasons: list[str]
    load_rule_applied: bool
    forecast_status: ForecastStatus


class MilesByLevelOut(Schema):
    low: float
    moderate: float
    high: float
    severe: float
    no_travel: float
    unknown: float


class RouteOut(Schema):
    id: str
    label: str
    provider: str
    geometry: str = Field(description="Encoded polyline (precision 5), simplified for display.")
    bbox: tuple[float, float, float, float] = Field(description="[west, south, east, north]")
    distance_mi: float
    driving_s: float
    duration_s: float = Field(description="Door-to-door time including rest breaks.")
    rest_stops: int
    arrival_utc: datetime
    arrival_local: datetime
    status: RouteStatus
    miles: MilesByLevelOut
    average_risk: float | None = Field(description="Mile-weighted 0–4 over known miles.")
    ranking_average_risk: float = Field(description="As used for ranking (Unknown = High).")
    rank: int
    checkpoints: list[CheckpointOut]
    warnings: list[str]


class EliminationOut(Schema):
    route_id: str
    criterion: CriterionKey
    value: float
    best_value: float


class DepartureSuggestionOut(Schema):
    delay_hours: int
    departure_utc: datetime
    departure_local: datetime
    route_id: str
    status: RouteStatus
    miles: MilesByLevelOut


class RecommendationOut(Schema):
    route_id: str | None = Field(description="None when no route could be assessed.")
    decided_by: CriterionKey | None
    status: Literal["clear", "caution", "unsafe", "unavailable"]
    all_unsafe: bool
    eliminations: list[EliminationOut]
    departure_suggestion: DepartureSuggestionOut | None
    searched_delay_hours: int


class HeatmapOut(Schema):
    """Cell centres plus [cell][hour] matrices for hours 0..48 after start_utc.

    The whole 0–48 h dataset is sent at once, so the slider never touches the network.
    Levels: 0 Low … 4 No Travel, null Unknown.
    """

    start_utc: datetime
    hours: int
    cell_deg: float
    cells: list[tuple[float, float]] = Field(description="[lat, lon] centres")
    combined: list[list[int | None]] = Field(description="All conditions + load rules.")
    wind: list[list[int | None]]
    rain: list[list[int | None]]
    snow: list[list[int | None]]
    wind_mph: list[list[float | None]] = Field(description="Effective wind (see ConditionsOut).")
    rain_in_hr: list[list[float | None]]
    snow_in_hr: list[list[float | None]]


class ExternalCallsOut(Schema):
    total: int
    failed: int
    by_provider: dict[str, int]
    weather_locations_requested: int
    weather_points_before_dedup: int
    weather_points_after_dedup: int
    weather_cache_hits: int
    routes_from_cache: bool


class MetaOut(Schema):
    timings_ms: dict[str, float]
    weather_lattice_deg: float = Field(
        description="Checkpoint forecasts are read at the nearest point of this lattice."
    )
    external_calls: ExternalCallsOut
    routing_provider: str
    weather_provider: str
    weather_downloaded_by: Literal["server", "browser"]
    warnings: list[str]
    generated_at: datetime


class TripPlanOut(Schema):
    origin: PlaceOut
    destination: PlaceOut
    origin_timezone: str
    departure_utc: datetime
    departure_local: datetime
    load_lb: float
    interval_mi: int
    hours_of_service: bool
    routes: list[RouteOut]
    recommendation: RecommendationOut
    heatmap: HeatmapOut
    meta: MetaOut


class ErrorOut(Schema):
    code: str
    message: str


# ---------- rules (methodology / legend) ----------


class BoundaryOut(Schema):
    value: float
    inclusive: bool


class BandTableOut(Schema):
    condition: Condition
    unit: str
    boundaries: list[BoundaryOut] = Field(
        description="Lower bounds of Moderate, High, Severe, No Travel."
    )


class LoadRuleOut(Schema):
    description: str
    wind_min_mph: float
    wind_max_mph: float | None
    load_over_lb: float | None
    result: RiskLevelName


class CriterionOut(Schema):
    key: CriterionKey
    label: str
    tolerance: float


class RulesOut(Schema):
    levels: list[RiskLevelName]
    tables: list[BandTableOut]
    load_rules: list[LoadRuleOut]
    gust_factor: float
    criteria: list[CriterionOut]
