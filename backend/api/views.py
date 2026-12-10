"""HTTP endpoints. Thin: validate → call a service → present."""

from __future__ import annotations

from typing import Any

from django.core.cache import cache
from django.http import HttpRequest
from ninja import NinjaAPI, Query, Router, Status
from ninja.errors import HttpError
from ninja.throttling import AnonRateThrottle

from api import schemas as s
from api.presenters import present_plan, present_rules
from domain.geo import LatLon
from providers.base import ProviderError, ProviderErrorKind
from providers.http import call_log
from services.registry import providers
from services.trip_planner import TripRequest, plan_trip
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
    key = f"geo:v1:{query.q.strip().lower()}:{query.limit}"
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


@router.post(
    "/trips/plan",
    response={200: s.TripPlanOut, 404: s.ErrorOut, 422: s.ErrorOut, 502: s.ErrorOut},
    throttle=[AnonRateThrottle("30/m")],
)
def plan(request: HttpRequest, body: s.TripRequestIn) -> Any:  # noqa: ARG001
    origin = LatLon(body.origin.lat, body.origin.lon)
    destination = LatLon(body.destination.lat, body.destination.lon)
    req = TripRequest(
        origin=origin,
        origin_label=body.origin.label,
        destination=destination,
        destination_label=body.destination.label,
        departure_local=body.departure_local,
        load_lb=body.load_lb,
        interval_mi=body.interval_mi,
        hours_of_service=body.hours_of_service,
    )
    try:
        validate_trip(req)
    except RequestValidationError as exc:
        return Status(422, s.ErrorOut(code=exc.code, message=str(exc)))
    with call_log() as log:
        try:
            result = plan_trip(req, log)
        except ProviderError as exc:
            if exc.kind is ProviderErrorKind.NO_ROUTE:
                return Status(
                    404,
                    s.ErrorOut(
                        code="no_route", message="No truck route found between these places."
                    ),
                )
            return Status(
                502,
                s.ErrorOut(
                    code="routing_unavailable",
                    message=f"Routing service unavailable ({exc.kind.value}). Please retry.",
                ),
            )
        return present_plan(result, log, providers().weather.name)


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
