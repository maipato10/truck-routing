from __future__ import annotations

import itertools
import json
from collections.abc import Iterator
from datetime import datetime, timedelta
from typing import Any

import pytest
from django.test import Client

from domain.geo import LatLon
from services.registry import use_providers
from tests.fakes import (
    ConstantWeather,
    DownRouting,
    FailingWeather,
    FieldWeather,
    FlakyWeather,
    providers,
)

CHI = {"label": "Chicago, IL", "lat": 41.8781, "lon": -87.6298}
DEN = {"label": "Denver, CO", "lat": 39.7392, "lon": -104.9903}
IND = {"label": "Indianapolis, IN", "lat": 39.7684, "lon": -86.1581}


def departure(hours: int = 1) -> str:
    # The origin is Chicago (America/Chicago): send Chicago wall-clock time.
    from zoneinfo import ZoneInfo

    return (datetime.now(ZoneInfo("America/Chicago")) + timedelta(hours=hours)).strftime(
        "%Y-%m-%dT%H:%M"
    )


def body(**overrides: Any) -> dict[str, Any]:
    b: dict[str, Any] = {
        "origin": CHI,
        "destination": IND,
        "departure_local": departure(),
        "load_lb": 20_000,
        "interval_mi": 25,
        "hours_of_service": True,
    }
    b.update(overrides)
    return b


def post(client: Client, payload: dict[str, Any]) -> tuple[int, Any]:
    r = client.post("/api/trips/plan", data=json.dumps(payload), content_type="application/json")
    return r.status_code, r.json()


@pytest.fixture
def client() -> Client:
    return Client()


@pytest.fixture
def calm() -> Iterator[ConstantWeather]:
    w = ConstantWeather()
    with use_providers(providers(w)):
        yield w


def test_happy_path_shape(client: Client, calm: ConstantWeather) -> None:
    status, data = post(client, body())
    assert status == 200
    assert len(data["routes"]) == 3
    assert data["origin_timezone"] == "America/Chicago"
    rec = data["recommendation"]
    assert rec["status"] == "clear"
    assert rec["route_id"] == "A"  # all calm → fastest wins
    assert rec["decided_by"] == "travel_time"
    for r in data["routes"]:
        cps = r["checkpoints"]
        assert cps[0]["distance_mi"] == 0
        assert cps[-1]["distance_mi"] == pytest.approx(r["distance_mi"], abs=0.1)
        assert all(c["level"] == "low" for c in cps)
        assert sum(c["stretch_mi"] for c in cps) == pytest.approx(r["distance_mi"], abs=0.2)
        etas = [c["eta_utc"] for c in cps]
        assert etas == sorted(etas)
    hm = data["heatmap"]
    assert hm["hours"] == 48
    assert len(hm["combined"]) == len(hm["cells"])
    assert all(len(row) == 49 for row in hm["combined"])
    assert data["meta"]["external_calls"]["weather_points_after_dedup"] <= 500


def test_checkpoint_interval_respected(client: Client, calm: ConstantWeather) -> None:
    _, data = post(client, body(interval_mi=10))
    cps = data["routes"][0]["checkpoints"]
    gaps = [b["distance_mi"] - a["distance_mi"] for a, b in itertools.pairwise(cps)]
    assert all(g == pytest.approx(10, abs=0.02) for g in gaps[:-1])
    assert 0 < gaps[-1] <= 10.01


def test_load_rule_escalates(client: Client) -> None:
    with use_providers(providers(ConstantWeather(wind=40, gust=45))):
        _, light = post(client, body(load_lb=20_000))
        _, heavy = post(client, body(load_lb=45_000))
    assert light["routes"][0]["checkpoints"][1]["level"] == "high"
    cp = heavy["routes"][0]["checkpoints"][1]
    assert cp["level"] == "severe"
    assert cp["load_rule_applied"] is True
    assert any("load rule" in r for r in cp["reasons"])
    assert heavy["recommendation"]["all_unsafe"] is True


def test_recommends_route_avoiding_storm(client: Client) -> None:
    # Severe wind only north of 41.5°N: the southern bow (fixture route C) avoids most of it.
    def field(p: LatLon) -> tuple[float, float, float, float]:
        return (50.0, 55.0, 0.0, 0.0) if p.lat > 41.0 else (5.0, 8.0, 0.0, 0.0)

    with use_providers(providers(FieldWeather(field))):
        _, data = post(client, body(destination=DEN))
    winner = data["recommendation"]["route_id"]
    by_id = {r["id"]: r for r in data["routes"]}
    assert by_id[winner]["miles"]["severe"] == min(r["miles"]["severe"] for r in data["routes"])
    assert data["recommendation"]["decided_by"] in {"no_travel_miles", "severe_miles"}


def test_all_unsafe_suggests_nothing_when_weather_never_clears(client: Client) -> None:
    with use_providers(providers(ConstantWeather(wind=60))):
        _, data = post(client, body())
    rec = data["recommendation"]
    assert rec["all_unsafe"] is True
    assert rec["departure_suggestion"] is None
    assert rec["searched_delay_hours"] == 48


def test_weather_outage_is_honest(client: Client) -> None:
    with use_providers(providers(FailingWeather())):
        status, data = post(client, body())
    assert status == 200
    assert data["recommendation"]["status"] == "unavailable"
    assert data["recommendation"]["route_id"] is None
    for r in data["routes"]:
        assert all(c["level"] == "unknown" for c in r["checkpoints"])
        assert r["miles"]["low"] == 0
    assert any("could not be loaded" in w for w in data["meta"]["warnings"])


def test_partial_weather_failure_is_flagged(client: Client) -> None:
    with use_providers(providers(FlakyWeather())):
        _, data = post(client, body(destination=DEN, interval_mi=10))
    levels = {c["level"] for r in data["routes"] for c in r["checkpoints"]}
    assert "unknown" in levels
    assert any("never as Low" in w for w in data["meta"]["warnings"])


def test_routing_outage_returns_502(client: Client) -> None:
    with use_providers(providers(ConstantWeather(), routing=(DownRouting(),))):
        status, data = post(client, body())
    assert status == 502
    assert data["code"] == "routing_unavailable"


@pytest.mark.parametrize(
    ("overrides", "code"),
    [
        ({"load_lb": -1}, 422),
        ({"load_lb": 90_000}, 422),
        ({"interval_mi": 15}, 422),
        ({"origin": {"label": "x", "lat": 95, "lon": 0}}, 422),
        ({"destination": CHI}, 422),
        ({"departure_local": "2020-01-01T08:00"}, 422),
        ({"departure_local": departure(24 * 9)}, 422),
    ],
)
def test_validation(
    client: Client, calm: ConstantWeather, overrides: dict[str, Any], code: int
) -> None:
    status, _ = post(client, body(**overrides))
    assert status == code


def test_second_search_is_served_from_cache(client: Client, calm: ConstantWeather) -> None:
    post(client, body())
    calls_after_first = len(calm.calls)
    _, data = post(client, body(interval_mi=10, load_lb=21_000))  # same weight class
    ext = data["meta"]["external_calls"]
    assert ext["routes_from_cache"] is True
    # The new interval adds a few new lattice points at most; the heatmap is fully cached
    assert ext["weather_cache_hits"] > 0
    assert len(calm.calls) - calls_after_first <= 1


def test_rules_endpoint(client: Client) -> None:
    data = client.get("/api/rules").json()
    assert data["levels"] == ["low", "moderate", "high", "severe", "no_travel"]
    rain = next(t for t in data["tables"] if t["condition"] == "rain")
    assert rain["boundaries"][-1] == {"value": 1.0, "inclusive": False}
    assert [c["key"] for c in data["criteria"]][:2] == ["no_travel_miles", "severe_miles"]


def test_geocode(client: Client, calm: ConstantWeather) -> None:
    r = client.get("/api/geocode", {"q": "denv"})
    assert r.status_code == 200
    assert r.json()[0]["label"].startswith("Denver")
    assert client.get("/api/geocode", {"q": "d"}).status_code == 422


def test_interactive_docs_and_schema_are_served(client: Client) -> None:
    assert client.get("/api/docs").status_code == 200
    schema = client.get("/api/openapi.json").json()
    assert "/api/trips/plan" in schema["paths"]
