"""HTTP endpoints. Thin: validate → call a service → present."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from django.conf import settings
from django.core.cache import cache
from django.http import HttpRequest
from ninja import NinjaAPI, Query, Router, Status
from ninja.errors import HttpError
from ninja.throttling import AnonRateThrottle

from api import schemas as s
from api.presenters import present_plan, present_rules
from domain.forecast_match import HourlySeries
from domain.geo import LatLon
from providers.base import ProviderError, ProviderErrorKind
from providers.http import call_log
from services.forecasts import ForecastBatch
from services.registry import providers, weather_in_browser
from services.trip_planner import TripRequest, plan_trip, weather_needs
from services.validation import RequestValidationError, validate_trip

router = Router()

GEOCODE_TTL_S = 24 * 3600


@router.get("/health", response=dict[str, str])
def health(request: HttpRequest) -> dict[str, str]:  # noqa: ARG001
    return {"status": "ok"}


@router.get("/rules", response=s.RulesOut)
def rules(request: HttpRequest) -> s.RulesOut:  # noqa: ARG001
    return present_rules()


@router.get(
    "/geocode",
    response={200: list[s.PlaceOut], 502: s.ErrorOut},
    throttle=[AnonRateThrottle("120/m")],
)
def geocode(request: HttpRequest, query: Query[s.GeocodeQuery]) -> Any:  # noqa: ARG001
    key = f"geo:v2:{query.q.strip().lower()}:{query.limit}"
    hit = cache.get(key)
    if hit is not None:
        return hit
    try:
        places = providers().geocoder.search(query.q, query.limit)
    except ProviderError as exc:
        return Status(502, s.ErrorOut(code="geocoder_unavailable", message=str(exc)))
    out = [s.PlaceOut(label=p.label, lat=p.position.lat, lon=p.position.lon) for p in places]
    cache.set(key, out, GEOCODE_TTL_S)
    return out


def _trip_request(body: s.TripRequestIn) -> TripRequest:
    return TripRequest(
        origin=LatLon(body.origin.lat, body.origin.lon),
        origin_label=body.origin.label,
        destination=LatLon(body.destination.lat, body.destination.lon),
        destination_label=body.destination.label,
        departure_local=body.departure_local,
        load_lb=body.load_lb,
        interval_mi=body.interval_mi,
        hours_of_service=body.hours_of_service,
    )


def _routing_error(exc: ProviderError) -> Any:
    if exc.kind is ProviderErrorKind.NO_ROUTE:
        return Status(
            404, s.ErrorOut(code="no_route", message="No truck route found between these places.")
        )
    return Status(
        502,
        s.ErrorOut(
            code="routing_unavailable",
            message=f"Routing service unavailable ({exc.kind.value}). Please retry.",
        ),
    )


def _supplied_batch(f: s.BrowserForecastsIn) -> ForecastBatch:
    """Browser forecasts → the batch the planner reads. A series whose columns disagree in length
    is dropped (that place shows as Unknown). They are used for this search only and never cached:
    one user's upload must not change what another user sees."""
    batch = ForecastBatch()
    for x in f.series:
        n = len(x.wind_mph)
        ok = n > 0 and len(x.gust_mph) == len(x.rain_in_hr) == len(x.snow_in_hr) == n
        batch.series[LatLon(x.lat, x.lon)] = (
            HourlySeries(
                start=datetime.fromtimestamp(x.start_unix, tz=UTC),
                wind_mph=x.wind_mph,
                gust_mph=x.gust_mph,
                rain_in_hr=x.rain_in_hr,
                snow_in_hr=x.snow_in_hr,
            )
            if ok
            else None
        )
    if f.failed:
        batch.errors = [f"open-meteo (browser) {f.failed} of {f.requests} requests failed"]
    return batch


@router.post(
    "/trips/weather-needs",
    response={200: s.WeatherNeedsOut, 404: s.ErrorOut, 422: s.ErrorOut, 502: s.ErrorOut},
    throttle=[AnonRateThrottle("30/m")],
)
def trip_weather_needs(request: HttpRequest, body: s.TripRequestIn) -> Any:  # noqa: ARG001
    """Step 1 of a search when the browser downloads the weather (ADR-024): plan the routes and
    list the forecast points and hours. Step 2 is /trips/plan with `forecasts`."""
    req = _trip_request(body)
    try:
        validate_trip(req)
    except RequestValidationError as exc:
        return Status(422, s.ErrorOut(code=exc.code, message=str(exc)))
    if not weather_in_browser():
        return s.WeatherNeedsOut(
            fetch_in_browser=False, source_url="", points=[], start_unix=0, hours=0
        )
    with call_log():
        try:
            needs = weather_needs(req)
        except ProviderError as exc:
            return _routing_error(exc)
    return s.WeatherNeedsOut(
        fetch_in_browser=True,
        source_url=settings.OPEN_METEO_URL.rstrip("/"),
        points=[(p.lat, p.lon) for p in needs.points],
        start_unix=int(needs.start_utc.timestamp()),
        hours=needs.hours,
    )


@router.post(
    "/trips/plan",
    response={200: s.TripPlanOut, 404: s.ErrorOut, 422: s.ErrorOut, 502: s.ErrorOut},
    throttle=[AnonRateThrottle("30/m")],
)
def plan(request: HttpRequest, body: s.TripRequestIn) -> Any:  # noqa: ARG001
    req = _trip_request(body)
    try:
        validate_trip(req)
    except RequestValidationError as exc:
        return Status(422, s.ErrorOut(code=exc.code, message=str(exc)))
    supplied = _supplied_batch(body.forecasts) if body.forecasts is not None else None
    with call_log() as log:
        try:
            result = plan_trip(req, log, supplied)
        except ProviderError as exc:
            return _routing_error(exc)
        return present_plan(result, log, providers().weather.name, body.forecasts)


api = NinjaAPI(
    title="Weather-Aware Truck Routing API",
    version="1.0.0",
    description="Three truck routes, ETA-matched weather risk per checkpoint, a recommendation "
    "and a 0–48 h corridor heatmap.",
)
api.add_router("/", router)


@api.exception_handler(HttpError)
def http_error(request: HttpRequest, exc: HttpError) -> Any:
    return api.create_response(
        request, {"code": "http_error", "message": str(exc)}, status=exc.status_code
    )


__all__ = ["api"]
