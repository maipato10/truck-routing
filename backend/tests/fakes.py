"""Hand-rolled test doubles that satisfy the provider Protocols."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from datetime import UTC, datetime

from domain.forecast_match import HourlySeries
from domain.geo import LatLon
from providers.base import ProviderError, ProviderErrorKind, ProviderRoute, TruckProfile
from providers.fixtures import FixtureGeocoder, FixtureRouting
from providers.http import CallLog
from services.registry import Providers


def today() -> datetime:
    return datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)


class ConstantWeather:
    """Same weather everywhere, for every hour."""

    name = "const-weather"
    horizon_hours = 8 * 24

    def __init__(self, wind: float = 5, gust: float = 8, rain: float = 0, snow: float = 0) -> None:
        self.values = (wind, gust, rain, snow)
        self.calls: list[int] = []

    def hourly(
        self, points: Sequence[LatLon], log: CallLog | None = None
    ) -> list[HourlySeries | None]:
        self.calls.append(len(points))
        n = self.horizon_hours
        w, g, r, s = self.values
        return [HourlySeries(today(), [w] * n, [g] * n, [r] * n, [s] * n) for _ in points]


class FieldWeather:
    """Weather as a function of position (time-invariant)."""

    name = "field-weather"
    horizon_hours = 8 * 24

    def __init__(self, fn: Callable[[LatLon], tuple[float, float, float, float]]) -> None:
        self.fn = fn

    def hourly(
        self, points: Sequence[LatLon], log: CallLog | None = None
    ) -> list[HourlySeries | None]:
        n = self.horizon_hours
        out: list[HourlySeries | None] = []
        for p in points:
            w, g, r, s = self.fn(p)
            out.append(HourlySeries(today(), [w] * n, [g] * n, [r] * n, [s] * n))
        return out


class FailingWeather:
    name = "failing-weather"
    horizon_hours = 192

    def hourly(
        self, points: Sequence[LatLon], log: CallLog | None = None
    ) -> list[HourlySeries | None]:
        raise ProviderError(self.name, ProviderErrorKind.RATE_LIMITED, "HTTP 429")


class FlakyWeather(ConstantWeather):
    """Fails every other batch (partial failure)."""

    name = "flaky-weather"

    def __init__(self) -> None:
        super().__init__()
        self.n = 0

    def hourly(
        self, points: Sequence[LatLon], log: CallLog | None = None
    ) -> list[HourlySeries | None]:
        self.n += 1
        if self.n % 2 == 0:
            raise ProviderError(self.name, ProviderErrorKind.TIMEOUT)
        return super().hourly(points, log)


class DuplicateRouting(FixtureRouting):
    """Returns 3 near-identical alternatives; only via-points can produce distinct routes."""

    name = "dup-routing"

    def routes(
        self,
        origin: LatLon,
        destination: LatLon,
        truck: TruckProfile,
        *,
        via: LatLon | None = None,
        alternatives: int = 0,
    ) -> list[ProviderRoute]:
        if via is not None:
            return super().routes(origin, destination, truck, via=via)
        base = super().routes(origin, destination, truck)[0]
        return [base] * (1 + alternatives)


class DownRouting:
    name = "down-routing"

    def routes(self, *args: object, **kwargs: object) -> list[ProviderRoute]:
        raise ProviderError(self.name, ProviderErrorKind.TIMEOUT)


def providers(weather: object, routing: tuple[object, ...] | None = None) -> Providers:
    return Providers(
        routing=routing or (FixtureRouting(),),  # type: ignore[arg-type]
        weather=weather,  # type: ignore[arg-type]
        geocoder=FixtureGeocoder(),
    )
