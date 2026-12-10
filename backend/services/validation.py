"""Cross-field request validation that needs domain knowledge (timezones, distances)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from domain.geo import haversine_m
from services.trip_planner import TripRequest, departure_to_utc, timezone_at

MAX_PAST = timedelta(hours=1)
# Departure + 48 h heatmap must fit in the 8-day forecast that starts at today's 00:00 UTC.
MAX_FUTURE = timedelta(days=5)
MIN_TRIP_M = 1_000.0


class RequestValidationError(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def validate_trip(req: TripRequest, now: datetime | None = None) -> None:
    now = now or datetime.now(UTC)
    if haversine_m(req.origin, req.destination) < MIN_TRIP_M:
        raise RequestValidationError(
            "same_place", "Origin and destination must be at least 1 km apart."
        )
    departure = departure_to_utc(req.departure_local, timezone_at(req.origin))
    if departure < now - MAX_PAST:
        raise RequestValidationError("departure_in_past", "Departure time is in the past.")
    if departure > now + MAX_FUTURE:
        raise RequestValidationError(
            "departure_too_far",
            "Departure must be within 5 days: forecasts beyond that are not reliable enough "
            "to plan a 48-hour corridor.",
        )
