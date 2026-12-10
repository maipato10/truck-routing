from __future__ import annotations

import pytest

from domain.corridor import CELL_LADDER_DEG, build_corridor, corridor_buffer_m
from domain.geo import LatLon, haversine_m
from domain.similarity import similarity


def line(lat0: float, lon0: float, lat1: float, lon1: float, n: int = 200) -> list[LatLon]:
    return [
        LatLon(lat0 + (lat1 - lat0) * i / (n - 1), lon0 + (lon1 - lon0) * i / (n - 1))
        for i in range(n)
    ]


def test_identical_routes_are_fully_similar() -> None:
    r = line(40, -100, 40, -99)
    assert similarity(r, r) == pytest.approx(1.0)


def test_parallel_route_far_away_is_distinct() -> None:
    a = line(40, -100, 40, -99)
    b = line(40.2, -100, 40.2, -99)  # ~22 km north
    assert similarity(a, b) == pytest.approx(0.0)


def test_partial_overlap_is_proportional() -> None:
    a = line(40, -100, 40, -99)
    # B shares the first half, then diverges north.
    b = line(40, -100, 40, -99.5, 100) + line(40, -99.5, 40.5, -99, 100)[1:]
    s = similarity(a, b)
    assert 0.45 < s < 0.6


def test_detour_loop_counts_as_similar() -> None:
    a = line(40, -100, 40, -99)
    loop = line(40, -99.5, 40.03, -99.5, 20) + line(40.03, -99.5, 40, -99.5, 20)
    b = line(40, -100, 40, -99.5, 100) + loop + line(40, -99.5, 40, -99, 100)
    assert similarity(a, b) > 0.95  # A is entirely contained in B


def test_similarity_works_at_high_latitude() -> None:
    a = line(60, -100, 60, -99)
    b = [LatLon(p.lat + 0.002, p.lon) for p in a]  # ~220 m offset
    assert similarity(a, b) == pytest.approx(1.0)


def test_corridor_contains_route_and_respects_budget() -> None:
    route = line(40, -100, 41, -95)
    grid = build_corridor([route], buffer_m=30_000, max_cells=150)
    assert 0 < len(grid.cells) <= 150
    assert grid.cell_deg in CELL_LADDER_DEG
    # every route point is within buffer + half a cell diagonal of some cell centre
    half_diag = grid.cell_deg * 111_195 * 0.75
    for p in route[::10]:
        assert min(haversine_m(p, c) for c in grid.cells) <= 30_000 + half_diag


def test_corridor_cells_lie_on_point_one_degree_lattice() -> None:
    grid = build_corridor([line(35, -118, 41, -74, 2000)], buffer_m=80_000, max_cells=400)
    assert len(grid.cells) <= 400
    for c in grid.cells:
        assert round(c.lat * 10) == pytest.approx(c.lat * 10, abs=1e-6)
        assert round(c.lon * 10) == pytest.approx(c.lon * 10, abs=1e-6)


def test_coast_to_coast_coarsens_cells() -> None:
    short = build_corridor([line(40, -100, 40.5, -99)], 25_000, 400)
    long = build_corridor([line(34, -118, 40.7, -74, 3000)], 80_000, 400)
    assert short.cell_deg < long.cell_deg


def test_corridor_is_deterministic() -> None:
    r = line(40, -100, 41, -95)
    assert build_corridor([r], 30_000, 200) == build_corridor([r], 30_000, 200)


def test_buffer_clamped() -> None:
    assert corridor_buffer_m(LatLon(40, -100), LatLon(40, -99.9)) == 25_000
    assert corridor_buffer_m(LatLon(34, -118), LatLon(40.7, -74)) == 80_000
