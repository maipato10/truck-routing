"""Provider interfaces. Services depend only on these Protocols, so providers can be swapped or mocked."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from enum import StrEnum
from typing import TYPE_CHECKING, Protocol

from domain.forecast_match import HourlySeries
from domain.geo import LatLon

if TYPE_CHECKING:
    from providers.http import CallLog


class ProviderErrorKind(StrEnum):
    TIMEOUT = "timeout"
    RATE_LIMITED = "rate_limited"
    UPSTREAM = "upstream"
    BAD_RESPONSE = "bad_response"
    NO_ROUTE = "no_route"
    DISABLED = "disabled"


class ProviderError(Exception):
    def __init__(self, provider: str, kind: ProviderErrorKind, detail: str = "") -> None:
        super().__init__(f"{provider}: {kind.value} {detail}".strip())
        self.provider = provider
        self.kind = kind
        self.detail = detail


@dataclass(frozen=True, slots=True)
class TruckProfile:
    gross_weight_lb: float


@dataclass(frozen=True, slots=True)
class ProviderRoute:
    points: list[LatLon]  # full-resolution geometry
    segment_durations_s: list[float]  # len(points) - 1, driving time per polyline segment
    distance_m: float
    duration_s: float
    major_roads: tuple[str, ...]  # e.g. ("I-80", "I-76"), longest first
    provider: str


class RoutingProvider(Protocol):
    name: str

    def routes(
        self,
        origin: LatLon,
        destination: LatLon,
        truck: TruckProfile,
        *,
        via: LatLon | None = None,
        alternatives: int = 0,
    ) -> list[ProviderRoute]:
        """Fastest route first. Raises ProviderError."""
        ...


class WeatherProvider(Protocol):
    name: str
    horizon_hours: int

    def hourly(
        self, points: Sequence[LatLon], log: CallLog | None = None
    ) -> list[HourlySeries | None]:
        """One series per point, in order. None = no data for that point.

        Called with an already deduplicated batch. Raises ProviderError when the whole batch fails.
        `log` is passed explicitly because batches run on worker threads.
        """
        ...


@dataclass(frozen=True, slots=True)
class Place:
    label: str
    position: LatLon


class Geocoder(Protocol):
    name: str

    def search(self, query: str, limit: int = 5) -> list[Place]: ...
