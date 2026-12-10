from __future__ import annotations

from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from domain.eta import (
    HOUR,
    Maneuver,
    cumulative_seconds,
    driving_seconds_at,
    elapsed_with_hos,
    eta,
    segment_durations_from_maneuvers,
)
from domain.forecast_match import HourlySeries, match

# ---------- ETA ----------


def test_maneuver_time_is_spread_by_length() -> None:
    cum = [0.0, 100.0, 300.0, 400.0]
    segs = segment_durations_from_maneuvers(cum, [Maneuver(0, 2, 30.0), Maneuver(2, 3, 50.0)])
    assert segs == pytest.approx([10.0, 20.0, 50.0])
    assert sum(segs) == pytest.approx(80.0)


def test_zero_length_maneuver_time_is_preserved() -> None:
    segs = segment_durations_from_maneuvers(
        [0.0, 100.0], [Maneuver(0, 0, 600.0), Maneuver(0, 1, 10.0)]
    )
    assert sum(segs) == pytest.approx(610.0)


def test_variable_speed_eta() -> None:
    # First 100 km slow (2 h), next 100 km fast (1 h): halfway is at 2 h, not 1.5 h.
    cum_m = [0.0, 100_000.0, 200_000.0]
    cum_s = cumulative_seconds([2 * HOUR, 1 * HOUR])
    assert driving_seconds_at(cum_m, cum_s, 100_000) == pytest.approx(2 * HOUR)
    assert driving_seconds_at(cum_m, cum_s, 150_000) == pytest.approx(2.5 * HOUR)


@pytest.mark.parametrize(
    ("driving_h", "elapsed_h"),
    [
        (0, 0),
        (8, 8),  # break is needed only after 8 h
        (8.5, 9.0),  # 30-min break inserted
        (11, 11.5),  # arrives at the 11-h limit before resting
        (12, 12 + 0.5 + 10),  # 10-h rest after 11 h of driving
        (19.5, 19.5 + 10 + 0.5 + 0.5),  # second shift past its 8-h mark
        (22, 22 + 10 + 0.5 + 0.5),
        (23, 23 + 20 + 0.5 + 0.5),
    ],
)
def test_hours_of_service(driving_h: float, elapsed_h: float) -> None:
    assert elapsed_with_hos(driving_h * HOUR) == pytest.approx(elapsed_h * HOUR)


def test_hos_toggle() -> None:
    dep = datetime(2026, 1, 1, 8, tzinfo=UTC)
    assert eta(dep, 12 * HOUR, hours_of_service=False) == dep + timedelta(hours=12)
    assert eta(dep, 12 * HOUR, hours_of_service=True) == dep + timedelta(hours=22.5)


# ---------- forecast time matching ----------

START = datetime(2026, 1, 1, 0, tzinfo=UTC)


def series(wind: list[float | None]) -> HourlySeries:
    n = len(wind)
    return HourlySeries(START, wind, [None] * n, [0.0] * n, [0.0] * n)


def test_worst_of_bracketing_hours() -> None:
    s = series([10, 20, 60, 15])
    c = match(s, START + timedelta(hours=1, minutes=10))
    assert c is not None
    assert c.wind_mph == 60  # h1 = 02:00 is worse than h0 = 01:00


def test_exact_hour_still_brackets_forward() -> None:
    s = series([10, 20, 5])
    c = match(s, START + timedelta(hours=1))
    assert c is not None
    assert c.wind_mph == 20


def test_beyond_horizon_is_unknown() -> None:
    s = series([10, 20, 30])
    assert match(s, START + timedelta(hours=1, minutes=59)) is not None
    assert match(s, START + timedelta(hours=2)) is None  # needs index 3
    assert match(s, START - timedelta(minutes=1)) is None


def test_missing_hour_falls_back_to_other_hour() -> None:
    c = match(series([None, 30, 0]), START + timedelta(minutes=30))
    assert c is not None
    assert c.wind_mph == 30


def test_timezone_aware_eta_matches_utc_series() -> None:
    # 18:30 in Chicago (CST, UTC-6) is 00:30 UTC the next day.
    s = HourlySeries(START, [1, 2, 3], [None] * 3, [0.0] * 3, [0.0] * 3)
    t_local = datetime(2025, 12, 31, 18, 30, tzinfo=ZoneInfo("America/Chicago"))
    c = match(s, t_local)
    assert c is not None
    assert c.wind_mph == 2


def test_naive_datetime_is_rejected() -> None:
    with pytest.raises(ValueError, match="aware"):
        match(series([1, 2]), datetime(2026, 1, 1))
