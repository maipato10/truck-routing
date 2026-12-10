from __future__ import annotations

import itertools
import math

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from domain.geo import (
    LatLon,
    cumulative_distances_m,
    decode_polyline,
    encode_polyline,
    haversine_m,
    point_at,
    simplify,
)
from domain.sampling import checkpoint_distances, sample_route, stretch_lengths_m
from domain.units import miles_to_meters


def test_haversine_known_distance() -> None:
    # Chicago → Denver great-circle is about 1,476 km.
    d = haversine_m(LatLon(41.8781, -87.6298), LatLon(39.7392, -104.9903))
    assert d == pytest.approx(1_475_900, rel=0.005)


def test_haversine_is_not_degree_arithmetic() -> None:
    # 1° of longitude at 60°N is half of 1° at the equator.
    eq = haversine_m(LatLon(0, 0), LatLon(0, 1))
    north = haversine_m(LatLon(60, 0), LatLon(60, 1))
    assert north == pytest.approx(eq / 2, rel=0.01)


def test_polyline_roundtrip() -> None:
    pts = [LatLon(38.5, -120.2), LatLon(40.7, -120.95), LatLon(43.252, -126.453)]
    assert encode_polyline(pts, 5) == "_p~iF~ps|U_ulLnnqC_mqNvxq`@"  # Google's reference
    decoded = decode_polyline(encode_polyline(pts, 6), 6)
    for a, b in zip(pts, decoded, strict=True):
        assert a.lat == pytest.approx(b.lat, abs=1e-6)
        assert a.lon == pytest.approx(b.lon, abs=1e-6)


def test_simplify_keeps_endpoints_and_drops_collinear() -> None:
    pts = [LatLon(40, -100 + i * 0.001) for i in range(1000)]
    out = simplify(pts, 10)
    assert out == [pts[0], pts[-1]]


def test_simplify_keeps_corner() -> None:
    pts = [LatLon(40, -100), LatLon(40, -99.5), LatLon(40.5, -99.5)]
    assert simplify(pts, 50) == pts


def straight_route(miles: float, n: int = 500) -> list[LatLon]:
    """A due-east route along 40°N of approximately `miles` length."""
    deg = miles_to_meters(miles) / haversine_m(LatLon(40, 0), LatLon(40, 1))
    return [LatLon(40, -100 + deg * i / (n - 1)) for i in range(n)]


@pytest.mark.parametrize(
    ("total_mi", "interval_mi", "expected"),
    [
        (100, 10, 11),  # exact multiple: 0,10,…,100
        (101, 10, 12),  # 0,…,100,101
        (5, 10, 2),  # shorter than one interval: origin + destination
        (10, 10, 2),
        (0, 10, 1),  # origin == destination
        (2500, 50, 51),
    ],
)
def test_checkpoint_count(total_mi: float, interval_mi: float, expected: int) -> None:
    ds = checkpoint_distances(miles_to_meters(total_mi), miles_to_meters(interval_mi))
    assert len(ds) == expected
    assert ds[0] == 0
    assert ds[-1] == pytest.approx(miles_to_meters(total_mi))


def test_microscopic_route_still_has_origin_and_destination() -> None:
    # Found by Hypothesis: D = 6e-5 m used to yield a single checkpoint with a 0 m stretch.
    assert checkpoint_distances(6.1e-5, 16093.44) == [0.0, 6.1e-5]


def test_float_noise_does_not_add_a_micro_checkpoint() -> None:
    ds = checkpoint_distances(3 * 1000.0 + 1e-10, 1000.0)
    assert len(ds) == 4


@settings(max_examples=200, deadline=None)
@given(
    total=st.floats(min_value=1, max_value=5_000_000),
    interval=st.sampled_from([miles_to_meters(m) for m in (10, 25, 50)]),
)
def test_property_count_and_spacing(total: float, interval: float) -> None:
    ds = checkpoint_distances(total, interval)
    assert len(ds) == max(1, math.ceil(total / interval - 1e-9)) + 1
    gaps = [b - a for a, b in itertools.pairwise(ds)]
    assert all(g == pytest.approx(interval) for g in gaps[:-1])
    assert 0 < gaps[-1] <= interval + 1e-6


@settings(max_examples=50, deadline=None)
@given(miles=st.floats(min_value=1, max_value=400), interval_mi=st.sampled_from([10, 25, 50]))
def test_property_sampled_points_are_interval_apart_on_the_ground(
    miles: float, interval_mi: int
) -> None:
    route = straight_route(miles)
    cum = cumulative_distances_m(route)
    samples = sample_route(route, cum, miles_to_meters(interval_mi))
    for a, b in list(itertools.pairwise(samples))[:-1]:  # the last gap is the remainder
        assert haversine_m(a.position, b.position) == pytest.approx(
            miles_to_meters(interval_mi), rel=1e-3
        )
    assert samples[0].position == route[0]
    assert samples[-1].position == route[-1]


def test_interpolated_point_lies_inside_segment() -> None:
    route = [LatLon(40, -100), LatLon(40, -99), LatLon(41, -99)]
    cum = cumulative_distances_m(route)
    p = point_at(route, cum, cum[1] + (cum[2] - cum[1]) / 2)
    assert p.lon == pytest.approx(-99)
    assert p.lat == pytest.approx(40.5)


def test_single_point_route() -> None:
    samples = sample_route([LatLon(40, -100)], [0.0], 1000)
    assert len(samples) == 1


@settings(max_examples=100, deadline=None)
@given(
    total=st.floats(min_value=0, max_value=5_000_000),
    interval=st.sampled_from([16093.44, 40233.6, 80467.2]),
)
def test_property_stretches_partition_the_route(total: float, interval: float) -> None:
    ds = checkpoint_distances(total, interval)
    stretches = stretch_lengths_m(ds)
    assert sum(stretches) == pytest.approx(total, abs=1e-6)
    assert all(s >= 0 for s in stretches)


def test_stretch_midpoint_attribution() -> None:
    assert stretch_lengths_m([0, 10, 20, 23]) == [5, 10, 6.5, 1.5]
