"""Table-driven boundary tests for every threshold, ambiguity and load rule."""

from __future__ import annotations

import pytest

from domain.risk import (
    GUST_FACTOR,
    RAIN_TABLE,
    SNOW_TABLE,
    WIND_TABLE,
    Condition,
    Conditions,
    RiskLevel,
    assess,
)

L, M, H, S, N = (
    RiskLevel.LOW,
    RiskLevel.MODERATE,
    RiskLevel.HIGH,
    RiskLevel.SEVERE,
    RiskLevel.NO_TRAVEL,
)


@pytest.mark.parametrize(
    ("mph", "expected"),
    [
        (0, L),
        (24.99, L),
        (25, M),  # "25–34" includes 25
        (34, M),
        (34.5, M),  # A1: gap between 34 and 35 → half-open band, stays Moderate
        (34.999, M),
        (35, H),
        (44.5, H),  # A1
        (45, S),
        (54.9, S),  # A1
        (55, N),  # "≥ 55" inclusive
        (120, N),
    ],
)
def test_wind_bands(mph: float, expected: RiskLevel) -> None:
    assert WIND_TABLE.classify(mph) is expected


@pytest.mark.parametrize(
    ("inches", "expected"),
    [
        (0, L),
        (0.0999, L),
        (0.10, M),  # "< 0.10" Low, so 0.10 is Moderate
        (0.2499, M),
        (0.25, H),  # A2: shared by 0.10–0.25 and 0.25–0.50 → higher band
        (0.4999, H),
        (0.50, S),  # A2
        (0.99, S),
        (1.00, S),  # A3: No Travel is "> 1.00", so exactly 1.00 stays Severe
        (1.0001, N),
        (3.0, N),
    ],
)
def test_rain_bands(inches: float, expected: RiskLevel) -> None:
    assert RAIN_TABLE.classify(inches) is expected


@pytest.mark.parametrize(
    ("inches", "expected"),
    [
        (0, L),
        (0.49, L),
        (0.5, M),  # "< 0.5" Low
        (0.99, M),
        (1.0, H),  # A4: shared → higher
        (1.99, H),
        (2.0, S),  # A4
        (3.0, S),  # A4: "> 3.0" strict
        (3.01, N),
    ],
)
def test_snow_bands(inches: float, expected: RiskLevel) -> None:
    assert SNOW_TABLE.classify(inches) is expected


def calm(**overrides: float | None) -> Conditions:
    base: dict[str, float | None] = {
        "wind_mph": 5.0,
        "gust_mph": 8.0,
        "rain_in_hr": 0.0,
        "snow_in_hr": 0.0,
    }
    base.update(overrides)
    return Conditions(**base)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    ("wind", "load", "expected", "load_rule"),
    [
        # ≥ 55 mph → No Travel for any load (it is the table itself, so the load is irrelevant)
        (55, 0, N, False),
        (60, 80_000, N, False),
        # 45–54 mph + > 30,000 lb → No Travel
        (45, 30_000, S, False),  # A5: exactly 30,000 is not "> 30,000"
        (45, 30_001, N, True),
        (54.9, 45_000, N, True),
        (50, 10_000, S, False),
        # 35–44 mph + > 40,000 lb → Severe
        (35, 40_000, H, False),  # A5
        (35, 40_001, S, True),
        (44.9, 45_000, S, True),
        (34.9, 45_000, M, False),  # just below the load-rule band
        (40, 20_000, H, False),
        # 45–54 & load in (30k, 40k]: the second rule fires and the third does not apply
        (46, 35_000, N, True),
    ],
)
def test_load_rules(wind: float, load: float, expected: RiskLevel, load_rule: bool) -> None:
    a = assess(calm(wind_mph=wind, gust_mph=None), load)
    assert a.level is expected
    assert a.load_rule_applied is load_rule


def test_combination_is_worst_of_conditions() -> None:
    a = assess(calm(wind_mph=30, rain_in_hr=0.3, snow_in_hr=2.5), 10_000)
    assert a.by_condition == {Condition.WIND: M, Condition.RAIN: H, Condition.SNOW: S}
    assert a.level is S


def test_load_rule_never_downgrades() -> None:
    # Wind 40 + heavy load → Severe, but rain is already No Travel.
    a = assess(calm(wind_mph=40, rain_in_hr=1.5), 45_000)
    assert a.level is N
    assert a.load_rule_applied is False  # did not change the outcome


def test_load_rule_reason_is_explained() -> None:
    a = assess(calm(wind_mph=40, gust_mph=None), 45_000)
    assert any("load rule" in r for r in a.reasons)


def test_gusts_raise_effective_wind() -> None:
    # Sustained 30 (Moderate), gusts 70 → 70 / 1.45 ≈ 48.3 → Severe.
    c = calm(wind_mph=30, gust_mph=70)
    assert c.effective_wind_mph == pytest.approx(70 / GUST_FACTOR)
    a = assess(c, 10_000)
    assert a.level is S
    assert "Gusts 70 mph (counted as 48 mph steady wind) → Severe" in a.reasons


def test_sustained_wind_reason_is_plain() -> None:
    # No strong gusts: the reason names the steady wind only.
    a = assess(calm(wind_mph=30, gust_mph=35), 10_000)
    assert "Wind 30 mph → Moderate" in a.reasons


def test_gust_below_sustained_equivalent_is_ignored() -> None:
    assert calm(wind_mph=30, gust_mph=40).effective_wind_mph == 30


def test_gust_feeds_load_rules() -> None:
    # Sustained 20, gusts 66 → ≈45.5 effective; load 35k → No Travel via load rule.
    assert assess(calm(wind_mph=20, gust_mph=66), 35_000).level is N


@pytest.mark.parametrize(
    "missing",
    [
        {"wind_mph": None},
        {"rain_in_hr": None},
        {"snow_in_hr": None},
        {"wind_mph": None, "rain_in_hr": None, "snow_in_hr": None},
        {"rain_in_hr": float("nan")},
        {"snow_in_hr": -1.0},
    ],
)
def test_missing_data_is_never_low(missing: dict[str, float | None]) -> None:
    a = assess(calm(**missing), 10_000)
    assert a.level is None
    assert a.is_unknown
    assert any("no forecast data" in r for r in a.reasons)


def test_missing_gust_alone_falls_back_to_sustained() -> None:
    assert assess(calm(gust_mph=None), 10_000).level is L


def test_unknown_keeps_lower_bound() -> None:
    a = assess(calm(rain_in_hr=0.6, snow_in_hr=None), 10_000)
    assert a.level is None
    assert a.at_least is S


def test_known_no_travel_is_certain_even_with_missing_data() -> None:
    # Nothing exceeds No Travel, so a missing variable cannot change the result.
    a = assess(calm(wind_mph=60, rain_in_hr=None), 10_000)
    assert a.level is N


def test_low_has_no_reasons_noise() -> None:
    assert assess(calm(), 10_000).reasons == ()
