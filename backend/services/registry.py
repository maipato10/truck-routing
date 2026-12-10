"""Provider wiring from settings. Tests swap providers with `use_providers`."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from functools import lru_cache

from django.conf import settings

from providers.base import Geocoder, RoutingProvider, WeatherProvider
from providers.fixtures import (
    FixtureGeocoder,
    FixtureRouting,
    FixtureWeather,
    UnavailableWeather,
)
from providers.open_meteo import OpenMeteoWeather
from providers.osrm import OsrmRouting
from providers.photon import PhotonGeocoder
from providers.valhalla import ValhallaRouting


@dataclass(frozen=True)
class Providers:
    routing: tuple[RoutingProvider, ...]  # tried in order: primary first, then fallbacks
    weather: WeatherProvider
    geocoder: Geocoder


@lru_cache(maxsize=1)
def _from_settings() -> Providers:
    weather_mode = settings.WEATHER_PROVIDER or settings.PROVIDER_MODE
    weather: WeatherProvider
    if weather_mode == "disabled":
        weather = UnavailableWeather()
    elif weather_mode == "fixture":
        weather = FixtureWeather()
    else:
        weather = OpenMeteoWeather(settings.OPEN_METEO_URL, settings.OPEN_METEO_API_KEY)
    if settings.PROVIDER_MODE == "fixture":
        return Providers((FixtureRouting(),), weather, FixtureGeocoder())
    return Providers(
        (ValhallaRouting(settings.VALHALLA_URL), OsrmRouting(settings.OSRM_URL)),
        weather,
        PhotonGeocoder(settings.PHOTON_URL),
    )


def weather_in_browser() -> bool:
    """True when the browser should download the forecasts (ADR-024): free Open-Meteo only, so no
    secret key is ever sent to a browser, and fixture/test weather stays on the server."""
    w = providers().weather
    return settings.WEATHER_FETCH == "browser" and isinstance(w, OpenMeteoWeather) and not w.api_key


_override: Providers | None = None


def providers() -> Providers:
    return _override or _from_settings()


@contextmanager
def use_providers(p: Providers) -> Iterator[None]:
    global _override
    previous, _override = _override, p
    try:
        yield
    finally:
        _override = previous
