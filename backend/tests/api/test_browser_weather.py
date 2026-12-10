"""ADR-024: the browser downloads the forecasts, the server plans and scores them."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any

import pytest
from django.test import Client, override_settings

from providers.open_meteo import OpenMeteoWeather
from services.registry import use_providers
from tests.api.test_plan_api import body, post
from tests.fakes import ConstantWeather, providers


@pytest.fixture
def client() -> Client:
    return Client()


def needs(client: Client, payload: dict[str, Any]) -> tuple[int, Any]:
    r = client.post(
        "/api/trips/weather-needs", data=json.dumps(payload), content_type="application/json"
    )
    return r.status_code, r.json()


def series_for(
    points: list[list[float]], start_unix: int, hours: int, wind: float, gust: float
) -> list[dict[str, Any]]:
    return [
        {
            "lat": lat,
            "lon": lon,
            "start_unix": start_unix,
            "wind_mph": [wind] * hours,
            "gust_mph": [gust] * hours,
            "rain_in_hr": [0.0] * hours,
            "snow_in_hr": [0.0] * hours,
        }
        for lat, lon in points
    ]


def test_needs_says_server_for_test_or_fixture_weather(client: Client) -> None:
    with use_providers(providers(ConstantWeather())):
        status, data = needs(client, body())
    assert status == 200
    assert data["fetch_in_browser"] is False
    assert data["points"] == []


def test_needs_lists_unique_points_and_hours_for_free_open_meteo(client: Client) -> None:
    with use_providers(providers(OpenMeteoWeather("https://api.open-meteo.com"))):
        status, data = needs(client, body())
    assert status == 200
    assert data["fetch_in_browser"] is True
    assert data["source_url"] == "https://api.open-meteo.com"
    pts = [tuple(p) for p in data["points"]]
    assert len(pts) == len(set(pts)) > 0
    start = datetime.fromtimestamp(data["start_unix"], tz=UTC)
    assert start.minute == 0
    # departure − 1 h to arrival + 48 h + 2 h: at least the 48 h heatmap plus the trip
    assert 50 <= data["hours"] <= 8 * 24


@pytest.mark.parametrize(
    ("weather", "mode"),
    [
        (OpenMeteoWeather("https://api.open-meteo.com", api_key="secret"), "browser"),
        (OpenMeteoWeather("https://api.open-meteo.com"), "server"),
    ],
)
def test_needs_stays_on_server_with_a_key_or_when_configured(
    client: Client, weather: OpenMeteoWeather, mode: str
) -> None:
    with override_settings(WEATHER_FETCH=mode), use_providers(providers(weather)):
        _, data = needs(client, body())
    assert data["fetch_in_browser"] is False


def test_plan_scores_browser_forecasts_and_never_asks_the_server_weather(client: Client) -> None:
    with use_providers(providers(OpenMeteoWeather("https://api.open-meteo.com"))):
        _, n = needs(client, body())
    server_weather = ConstantWeather()  # calm: if it were used, every checkpoint would be Low
    with use_providers(providers(server_weather)):
        forecasts = {
            "series": series_for(n["points"], n["start_unix"], n["hours"], wind=50, gust=55),
            "requests": 3,
            "failed": 0,
            "cache_hits": 0,
            "elapsed_ms": 900,
        }
        status, data = post(client, body(forecasts=forecasts))
    assert status == 200
    assert server_weather.calls == []
    assert all(c["level"] == "severe" for r in data["routes"] for c in r["checkpoints"])
    assert data["recommendation"]["all_unsafe"] is True
    meta = data["meta"]
    assert meta["weather_downloaded_by"] == "browser"
    assert meta["external_calls"]["total"] == 3
    assert meta["timings_ms"]["weather_browser"] == 900


def test_missing_or_malformed_browser_points_are_unknown_never_low(client: Client) -> None:
    with use_providers(providers(OpenMeteoWeather("https://api.open-meteo.com"))):
        _, n = needs(client, body())
    sent = series_for(n["points"], n["start_unix"], n["hours"], wind=5, gust=8)
    sent[0]["gust_mph"] = sent[0]["gust_mph"][:-1]  # columns disagree → dropped
    del sent[1]  # never sent
    with use_providers(providers(ConstantWeather())):
        forecasts = {"series": sent, "requests": 2, "failed": 1}
        _, data = post(client, body(forecasts=forecasts))
    levels = [c["level"] for r in data["routes"] for c in r["checkpoints"]]
    assert "unknown" in levels
    assert "low" in levels
    assert any("could not be loaded" in w for w in data["meta"]["warnings"])
    assert data["meta"]["external_calls"]["failed"] == 1


def test_browser_forecasts_are_not_cached_for_other_users(client: Client) -> None:
    with use_providers(providers(OpenMeteoWeather("https://api.open-meteo.com"))):
        _, n = needs(client, body())
    calm = ConstantWeather()
    with use_providers(providers(calm)):
        storm = {"series": series_for(n["points"], n["start_unix"], n["hours"], 50, 55)}
        post(client, body(forecasts=storm))
        _, data = post(client, body())  # no forecasts: the server fetches its own
    assert calm.calls  # the server had to download: nothing was cached from the upload
    assert all(c["level"] == "low" for r in data["routes"] for c in r["checkpoints"])
    assert data["meta"]["weather_downloaded_by"] == "server"


def test_oversized_upload_is_rejected(client: Client) -> None:
    point = {"lat": 41.0, "lon": -87.0, "start_unix": 0}
    too_long = {
        k: [1.0] * (8 * 24 + 1) for k in ("wind_mph", "gust_mph", "rain_in_hr", "snow_in_hr")
    }
    with use_providers(providers(ConstantWeather())):
        status, _ = post(client, body(forecasts={"series": [{**point, **too_long}]}))
    assert status == 422


def test_one_search_prepares_the_trip_once(client: Client, monkeypatch: pytest.MonkeyPatch) -> None:
    # /weather-needs then /plan is one search: routes, checkpoints and corridor are built once.
    import services.trip_planner as tp

    calls = 0
    real = tp._prepare

    def counting(req: tp.TripRequest) -> tp._Prepared:
        nonlocal calls
        calls += 1
        return real(req)

    monkeypatch.setattr(tp, "_prepare", counting)
    none: dict[str, Any] = {"series": []}
    with use_providers(providers(OpenMeteoWeather("https://api.open-meteo.com"))):
        needs(client, body())
        status, data = post(client, body(forecasts=none))
        assert status == 200
        assert calls == 1
        assert data["meta"]["external_calls"]["routes_from_cache"] is True
        post(client, body(load_lb=45_000, forecasts=none))  # a different trip is prepared again
    assert calls == 2
