from __future__ import annotations

import pytest

from domain.geo import LatLon, haversine_m
from domain.similarity import similarity
from providers.base import ProviderError, TruckProfile
from providers.fixtures import FixtureRouting
from services.routes import DISTINCT_BELOW, plan_routes, via_point
from tests.fakes import DownRouting, DuplicateRouting

CHI, DEN = LatLon(41.8781, -87.6298), LatLon(39.7392, -104.9903)
TRUCK = TruckProfile(80_000)


def test_via_point_is_perpendicular_and_scaled() -> None:
    v = via_point(LatLon(40, -100), LatLon(40, -90), 0.2)
    mid = LatLon(40, -95)
    trip = haversine_m(LatLon(40, -100), LatLon(40, -90))
    assert haversine_m(mid, v) == pytest.approx(0.2 * trip, rel=0.05)
    assert v.lat > 40  # positive offset is to the left of an eastbound trip (north)


def test_three_distinct_routes_from_provider() -> None:
    rs = plan_routes((FixtureRouting(),), CHI, DEN, TRUCK)
    assert len(rs.routes) == 3
    for i in range(3):
        for j in range(i + 1, 3):
            assert similarity(rs.routes[i].points, rs.routes[j].points) < DISTINCT_BELOW


def test_duplicates_are_replaced_by_via_routes() -> None:
    rs = plan_routes((DuplicateRouting(),), CHI, DEN, TRUCK)
    assert len(rs.routes) == 3
    assert any("through a different area" in n for n in rs.notes)
    assert rs.similarities[0][1] < DISTINCT_BELOW


def test_fallback_provider_used_when_primary_down() -> None:
    rs = plan_routes((DownRouting(), FixtureRouting()), CHI, DEN, TRUCK)  # type: ignore[arg-type]
    assert rs.routes[0].provider == "fixture"
    assert "general road planner" in rs.notes[0]
    assert "truck restrictions" in rs.notes[0]


def test_all_providers_down_raises() -> None:
    with pytest.raises(ProviderError):
        plan_routes((DownRouting(),), CHI, DEN, TRUCK)  # type: ignore[arg-type]


def test_routes_are_cached() -> None:
    first = plan_routes((FixtureRouting(),), CHI, DEN, TRUCK)
    assert not first.from_cache
    assert plan_routes((FixtureRouting(),), CHI, DEN, TRUCK).from_cache
    # a different weight class is a different truck profile → not shared
    assert not plan_routes((FixtureRouting(),), CHI, DEN, TruckProfile(40_000)).from_cache
