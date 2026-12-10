"""Risk classification: the spec's threshold table and load rules, encoded as data.

Spec ambiguities, and how each is resolved (ADR-004 .. ADR-007; boundary tests in tests/domain/test_risk.py):
* A gap between two bands written as integers (wind 34 / 35): bands are half-open, [25, 35), so
  34.5 mph counts as Moderate. Forecast values are never rounded before classification.
* A value shared by two bands (rain 0.25, 0.50; snow 1.0, 2.0) goes to the HIGHER band (safety first).
* The spec writes the No Travel bound for rain and snow as a strict ">", so exactly 1.00 in/hr of
  rain or 3.0 in/hr of snow is Severe. An explicit strict inequality is honoured as written.
* Load thresholds are strict ("> 30,000 lb"), so exactly 30,000 lb does not escalate.
* Combination: worst of wind / rain / snow, then load rules, which can only escalate.
* Wind: effective = max(sustained, gust / GUST_FACTOR). See GUST_FACTOR.
* Missing inputs never become Low: the result is Unknown unless a known input is already No Travel.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import IntEnum, StrEnum


class RiskLevel(IntEnum):
    """Ordered risk scale. The integer value is also the 0–4 scale used for 'average risk'."""

    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4

    @property
    def label(self) -> str:
        return _LABELS[self]


_LABELS = {
    RiskLevel.LOW: "Low",
    RiskLevel.MODERATE: "Moderate",
    RiskLevel.HIGH: "High",
    RiskLevel.SEVERE: "Severe",
    RiskLevel.NO_TRAVEL: "No Travel",
}


class Condition(StrEnum):
    WIND = "wind"
    RAIN = "rain"
    SNOW = "snow"


@dataclass(frozen=True, slots=True)
class Boundary:
    """Lower bound of the next band up. `inclusive`: whether the bound value itself is in that band."""

    value: float
    inclusive: bool

    def reached_by(self, x: float) -> bool:
        return x >= self.value if self.inclusive else x > self.value


@dataclass(frozen=True, slots=True)
class BandTable:
    condition: Condition
    unit: str
    # Boundaries into MODERATE, HIGH, SEVERE, NO_TRAVEL, in that order.
    boundaries: tuple[Boundary, Boundary, Boundary, Boundary]

    def classify(self, x: float) -> RiskLevel:
        level = RiskLevel.LOW
        for i, b in enumerate(self.boundaries, start=1):
            if b.reached_by(x):
                level = RiskLevel(i)
        return level


WIND_TABLE = BandTable(
    Condition.WIND,
    "mph",
    (Boundary(25, True), Boundary(35, True), Boundary(45, True), Boundary(55, True)),
)
RAIN_TABLE = BandTable(
    Condition.RAIN,
    "in/hr",
    (Boundary(0.10, True), Boundary(0.25, True), Boundary(0.50, True), Boundary(1.00, False)),
)
SNOW_TABLE = BandTable(
    Condition.SNOW,
    "in/hr",
    (Boundary(0.5, True), Boundary(1.0, True), Boundary(2.0, True), Boundary(3.0, False)),
)
TABLES = (WIND_TABLE, RAIN_TABLE, SNOW_TABLE)

# NWS criteria: Wind Advisory is 31 mph sustained or 46 gusts (ratio 1.48); High Wind Warning is
# 40 sustained or 58 gusts (1.45). Dividing a gust by 1.45 gives its "sustained-equivalent" speed,
# which lets the spec's single wind table weigh gusty days without classifying every 26 mph gust
# as Moderate.
GUST_FACTOR = 1.45


@dataclass(frozen=True, slots=True)
class LoadRule:
    wind_min_mph: float  # inclusive
    wind_max_mph: float | None  # exclusive; None = unbounded
    load_over_lb: float | None  # strict ">"; None = any load
    result: RiskLevel

    def applies(self, wind_mph: float, load_lb: float) -> bool:
        if wind_mph < self.wind_min_mph:
            return False
        if self.wind_max_mph is not None and wind_mph >= self.wind_max_mph:
            return False
        return self.load_over_lb is None or load_lb > self.load_over_lb

    def describe(self) -> str:
        upper = f"–{self.wind_max_mph - 1:g}" if self.wind_max_mph is not None else "+"
        load = "any load" if self.load_over_lb is None else f"load > {self.load_over_lb:,.0f} lb"
        return f"wind {self.wind_min_mph:g}{upper} mph with {load} → {self.result.label}"


LOAD_RULES = (
    LoadRule(55, None, None, RiskLevel.NO_TRAVEL),
    LoadRule(45, 55, 30_000, RiskLevel.NO_TRAVEL),
    LoadRule(35, 45, 40_000, RiskLevel.SEVERE),
)


@dataclass(frozen=True, slots=True)
class Conditions:
    """Weather at one place and time, in rule units. None = the provider gave no value."""

    wind_mph: float | None
    gust_mph: float | None
    rain_in_hr: float | None
    snow_in_hr: float | None

    @property
    def effective_wind_mph(self) -> float | None:
        if self.wind_mph is None:
            return None
        if self.gust_mph is None:
            return self.wind_mph
        return max(self.wind_mph, self.gust_mph / GUST_FACTOR)


@dataclass(frozen=True, slots=True)
class Assessment:
    level: RiskLevel | None  # None = Unknown
    by_condition: dict[Condition, RiskLevel | None]
    reasons: tuple[str, ...]
    load_rule_applied: bool = False
    at_least: RiskLevel | None = field(default=None)  # lower bound when level is Unknown

    @property
    def is_unknown(self) -> bool:
        return self.level is None


def assess(conditions: Conditions, load_lb: float) -> Assessment:
    """Classify one checkpoint. Pure and total: any input yields an Assessment."""
    wind = conditions.effective_wind_mph
    values = {
        Condition.WIND: wind,
        Condition.RAIN: conditions.rain_in_hr,
        Condition.SNOW: conditions.snow_in_hr,
    }
    by_condition: dict[Condition, RiskLevel | None] = {}
    reasons: list[str] = []
    for table in TABLES:
        v = values[table.condition]
        if v is None or v != v or v < 0:  # missing, NaN or nonsensical
            by_condition[table.condition] = None
            reasons.append(f"{table.condition.value.capitalize()}: no forecast data")
            continue
        lvl = table.classify(v)
        by_condition[table.condition] = lvl
        if lvl > RiskLevel.LOW:
            reasons.append(_condition_reason(table, v, lvl, conditions))

    known = [lvl for lvl in by_condition.values() if lvl is not None]
    weather_level = max(known) if known else None

    load_level: RiskLevel | None = None
    load_reason: str | None = None
    if wind is not None:
        for rule in LOAD_RULES:
            if rule.load_over_lb is not None and rule.applies(wind, load_lb):
                load_level = rule.result
                load_reason = f"Load {load_lb:,.0f} lb with wind {wind:.0f} mph → {rule.result.label} (load rule)"
                break

    candidates = [lvl for lvl in (weather_level, load_level) if lvl is not None]
    best_known = max(candidates) if candidates else None
    load_applied = load_level is not None and (weather_level is None or load_level > weather_level)
    if load_applied and load_reason:
        reasons.append(load_reason)

    if any(lvl is None for lvl in by_condition.values()) and best_known != RiskLevel.NO_TRAVEL:
        return Assessment(None, by_condition, tuple(reasons), load_applied, at_least=best_known)
    assert best_known is not None
    return Assessment(best_known, by_condition, tuple(reasons), load_applied)


def _condition_reason(table: BandTable, v: float, lvl: RiskLevel, c: Conditions) -> str:
    if table.condition is Condition.WIND:
        if (
            c.gust_mph is not None
            and c.wind_mph is not None
            and c.gust_mph / GUST_FACTOR > c.wind_mph
        ):
            return f"Gusts {c.gust_mph:.0f} mph (counted as {v:.0f} mph steady wind) → {lvl.label}"
        return f"Wind {v:.0f} mph → {lvl.label}"
    noun = "Rain" if table.condition is Condition.RAIN else "Snow"
    return f"{noun} {v:.2f} {table.unit} → {lvl.label}"
