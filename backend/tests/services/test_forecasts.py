from __future__ import annotations

from domain.geo import LatLon
from providers.http import CallLog
from services.forecasts import CHUNK_SIZE, choose_lattice, fetch_forecasts, snap
from tests.fakes import ConstantWeather, FlakyWeather


def test_snap_lattice() -> None:
    assert snap(LatLon(41.8781, -87.6298), 0.1) == LatLon(41.9, -87.6)
    assert snap(LatLon(41.8781, -87.6298), 0.3) == LatLon(42.0, -87.6)


def test_choose_lattice_respects_budget() -> None:
    pts = [LatLon(40, -120 + i * 0.05) for i in range(1000)]  # 50° of longitude
    deg = choose_lattice(pts, 200)
    assert len({snap(p, deg) for p in pts}) <= 200
    assert choose_lattice(pts[:10], 200) == 0.1


def test_dedup_cache_and_chunking() -> None:
    weather = ConstantWeather()
    keys = [LatLon(40 + i * 0.1, -100) for i in range(250)]
    log = CallLog()
    batch = fetch_forecasts(weather, keys + keys[:50], log)
    assert batch.requested_points == 300
    assert batch.unique_points == 250
    assert sorted(weather.calls) == sorted([CHUNK_SIZE, CHUNK_SIZE, 50])
    # second call: everything from cache, no provider calls
    weather.calls.clear()
    log2 = CallLog()
    batch2 = fetch_forecasts(weather, keys, log2)
    assert weather.calls == []
    assert log2.cache_hits["forecast"] == 250
    assert all(batch2.get(k) is not None for k in keys)


def test_partial_failure_marks_only_failed_chunk() -> None:
    weather = FlakyWeather()
    keys = [LatLon(30 + i * 0.1, -90) for i in range(200)]
    batch = fetch_forecasts(weather, keys, CallLog())
    missing = [k for k in keys if batch.get(k) is None]
    assert len(missing) == 100
    assert batch.errors == ["flaky-weather timeout"]
    # failures are not cached: a retry fetches them again
    again = fetch_forecasts(ConstantWeather(), keys, CallLog())
    assert all(again.get(k) is not None for k in keys)
