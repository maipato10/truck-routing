"""Open-Meteo hourly forecast: many locations per request, US units, UTC unix timestamps."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Any

from domain.forecast_match import HourlySeries
from domain.geo import LatLon
from providers.base import ProviderError, ProviderErrorKind
from providers.http import CallLog, request_json

HOURLY_VARS = "wind_speed_10m,wind_gusts_10m,rain,showers,snowfall"
FORECAST_DAYS = 8  # covers the 0–48 h heatmap for departures up to ~6 days out, plus long HOS trips


class OpenMeteoWeather:
    name = "open-meteo"
    horizon_hours = FORECAST_DAYS * 24

    def __init__(self, base_url: str, api_key: str = "") -> None:
        # The commercial tier uses a different host and the same API.
        self.base_url = "https://customer-api.open-meteo.com" if api_key else base_url.rstrip("/")
        self.api_key = api_key

    def hourly(
        self, points: Sequence[LatLon], log: CallLog | None = None
    ) -> list[HourlySeries | None]:
        if not points:
            return []
        params: dict[str, Any] = {
            "latitude": ",".join(f"{p.lat:.4f}" for p in points),
            "longitude": ",".join(f"{p.lon:.4f}" for p in points),
            "hourly": HOURLY_VARS,
            "wind_speed_unit": "mph",
            "precipitation_unit": "inch",
            "timezone": "GMT",
            "timeformat": "unixtime",
            "forecast_days": FORECAST_DAYS,
        }
        if self.api_key:
            params["apikey"] = self.api_key
        data = request_json(
            self.name,
            "GET",
            f"{self.base_url}/v1/forecast",
            params=params,
            locations=len(points),
            log=log,
        )
        items = data if isinstance(data, list) else [data]
        if len(items) != len(points):
            raise ProviderError(
                self.name, ProviderErrorKind.BAD_RESPONSE, "location count mismatch"
            )
        return [parse_location(item) for item in items]


def _num(v: Any) -> float | None:
    return float(v) if isinstance(v, int | float) else None


def parse_location(item: dict[str, Any]) -> HourlySeries | None:
    hourly = item.get("hourly")
    if not hourly or not hourly.get("time"):
        return None
    times = hourly["time"]
    n = len(times)

    def col(name: str) -> list[float | None]:
        values = hourly.get(name) or [None] * n
        return [_num(v) for v in values]

    rain, showers = col("rain"), col("showers")
    liquid = [
        None if r is None and s is None else (r or 0.0) + (s or 0.0)
        for r, s in zip(rain, showers, strict=True)
    ]
    return HourlySeries(
        start=datetime.fromtimestamp(times[0], tz=UTC),
        wind_mph=col("wind_speed_10m"),
        gust_mph=col("wind_gusts_10m"),
        rain_in_hr=liquid,
        snow_in_hr=col("snowfall"),
    )
