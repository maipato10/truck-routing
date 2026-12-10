"""Deterministic offline providers for tests, the e2e suite and demos without network access.

The weather is a synthetic storm drifting east across the central US, so a Chicago → Denver
search shows every risk level and the heatmap visibly moves with the slider.
"""

from __future__ import annotations

import itertools
import math
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta

from domain.forecast_match import HourlySeries
from domain.geo import LatLon, haversine_m, interpolate
from providers.base import Place, ProviderError, ProviderErrorKind, ProviderRoute, TruckProfile
from providers.http import CallLog

_HIGHWAY_MPS = 60 * 1609.344 / 3600
_CITY_MPS = 30 * 1609.344 / 3600


def _polyline(waypoints: Sequence[LatLon], step_m: float = 1000.0) -> list[LatLon]:
    pts: list[LatLon] = [waypoints[0]]
    for a, b in itertools.pairwise(waypoints):
        n = max(1, math.ceil(haversine_m(a, b) / step_m))
        pts.extend(interpolate(a, b, i / n) for i in range(1, n + 1))
    return pts


def _bow(origin: LatLon, destination: LatLon, offset: float) -> LatLon:
    mid = interpolate(origin, destination, 0.5)
    dlat, dlon = destination.lat - origin.lat, destination.lon - origin.lon
    return LatLon(mid.lat - dlon * offset, mid.lon + dlat * offset)


def _route(waypoints: Sequence[LatLon], name: str) -> ProviderRoute:
    pts = _polyline(waypoints)
    durations: list[float] = []
    dist = 0.0
    total = sum(haversine_m(a, b) for a, b in itertools.pairwise(pts))
    for a, b in itertools.pairwise(pts):
        d = haversine_m(a, b)
        urban = dist < 15_000 or dist > total - 15_000
        durations.append(d / (_CITY_MPS if urban else _HIGHWAY_MPS))
        dist += d
    return ProviderRoute(pts, durations, total, sum(durations), (name,), "fixture")


class FixtureRouting:
    name = "fixture-routing"

    def routes(
        self,
        origin: LatLon,
        destination: LatLon,
        truck: TruckProfile,  # noqa: ARG002
        *,
        via: LatLon | None = None,
        alternatives: int = 0,
    ) -> list[ProviderRoute]:
        if haversine_m(origin, destination) < 1:
            raise ProviderError(self.name, ProviderErrorKind.NO_ROUTE, "same point")
        if via is not None:
            return [_route([origin, via, destination], "FX-VIA")]
        out = [_route([origin, destination], "FX-1")]
        for k, offset in enumerate((0.18, -0.25)[:alternatives], start=2):
            out.append(_route([origin, _bow(origin, destination, offset), destination], f"FX-{k}"))
        return out


def _storm(lat: float, lon: float, hours: float) -> tuple[float, float, float, float]:
    """(wind, gust, rain, snow) of a storm whose centre moves ~25 km/h east from western Kansas."""
    centre = LatLon(40.0 + 1.5 * math.sin(hours / 18), -101.5 + 0.30 * hours)
    d_km = haversine_m(LatLon(lat, lon), centre) / 1000
    core = math.exp(-((d_km / 260) ** 2))
    wind = 10 + 44 * core
    gust = wind * 1.35
    precip = 1.1 * math.exp(-((d_km / 180) ** 2))
    snow_share = 1.0 if lat >= 41.0 else 0.0
    return wind, gust, precip * (1 - snow_share), precip * 2.8 * snow_share


class FixtureWeather:
    name = "fixture-weather"
    horizon_hours = 8 * 24

    def hourly(
        self,
        points: Sequence[LatLon],
        log: CallLog | None = None,  # noqa: ARG002
    ) -> list[HourlySeries | None]:
        start = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
        epoch = start - timedelta(days=(start - datetime(2026, 1, 1, tzinfo=UTC)).days % 3)
        offset_h = (start - epoch).total_seconds() / 3600
        out: list[HourlySeries | None] = []
        for p in points:
            rows = [_storm(p.lat, p.lon, offset_h + h) for h in range(self.horizon_hours)]
            out.append(
                HourlySeries(
                    start=start,
                    wind_mph=[round(r[0], 1) for r in rows],
                    gust_mph=[round(r[1], 1) for r in rows],
                    rain_in_hr=[round(r[2], 3) for r in rows],
                    snow_in_hr=[round(r[3], 3) for r in rows],
                )
            )
        return out


class UnavailableWeather:
    """Simulates a missing/invalid weather API key: every call fails."""

    name = "weather-unavailable"
    horizon_hours = 0

    def hourly(
        self,
        points: Sequence[LatLon],  # noqa: ARG002
        log: CallLog | None = None,  # noqa: ARG002
    ) -> list[HourlySeries | None]:
        raise ProviderError(self.name, ProviderErrorKind.DISABLED, "weather provider disabled")


_CITIES = {
    "Chicago, IL, US": LatLon(41.8781, -87.6298),
    "Denver, CO, US": LatLon(39.7392, -104.9903),
    "Dallas, TX, US": LatLon(32.7767, -96.7970),
    "Kansas City, MO, US": LatLon(39.0997, -94.5786),
    "Indianapolis, IN, US": LatLon(39.7684, -86.1581),
    "Los Angeles, CA, US": LatLon(34.0522, -118.2437),
    "New York, NY, US": LatLon(40.7128, -74.0060),
    "Atlanta, GA, US": LatLon(33.7490, -84.3880),
    "Omaha, NE, US": LatLon(41.2565, -95.9345),
    "Cheyenne, WY, US": LatLon(41.1400, -104.8202),
    "Salt Lake City, UT, US": LatLon(40.7608, -111.8910),
    "Seattle, WA, US": LatLon(47.6062, -122.3321),
}


class FixtureGeocoder:
    name = "fixture-geocoder"

    def search(self, query: str, limit: int = 5) -> list[Place]:
        q = query.strip().lower()
        return [Place(label, pos) for label, pos in _CITIES.items() if q in label.lower()][:limit]
