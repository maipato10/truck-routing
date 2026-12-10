"""Route risk summaries and the recommendation policy.

Fixed order from the spec: fewest Severe miles, then fewest High miles, then lowest average risk,
then shortest travel time. Decisions this module makes on top of that (ADR-013 .. ADR-016):
* No Travel miles rank FIRST, ahead of Severe. A No Travel mile is strictly worse than a Severe
  mile, and the spec's order puts worse levels first.
* Average risk is mile-weighted on the 0–4 scale (Low 0 … No Travel 4). Weighting per checkpoint
  would give the 3-mile stub at the destination the same weight as a full interval.
* Unknown miles (no forecast) count as High when ranking. They can never make a route look safer,
  and they do not swamp the ranking the way counting them as Severe would.
* Near-ties: lexicographic elimination with tolerances. At each criterion, keep every route within
  `tolerance` of the best and drop the rest. Unlike a pairwise epsilon comparator this is
  well-defined (no intransitive cycles), and a dropped route can be told exactly where it lost.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from enum import StrEnum
from typing import Literal

from domain.risk import RiskLevel
from domain.units import meters_to_miles


class RouteStatus(StrEnum):
    CLEAR = "clear"  # Low / Moderate only
    CAUTION = "caution"  # some High or Unknown miles
    UNSAFE = "unsafe"  # any Severe or No Travel miles


@dataclass(frozen=True, slots=True)
class RouteRiskSummary:
    miles_by_level: dict[RiskLevel, float]
    unknown_miles: float
    total_miles: float
    duration_s: float
    average_risk: float | None  # over known miles; None if nothing is known
    ranking_average_risk: float  # Unknown counted as High

    @property
    def no_travel_miles(self) -> float:
        return self.miles_by_level[RiskLevel.NO_TRAVEL]

    @property
    def severe_miles(self) -> float:
        return self.miles_by_level[RiskLevel.SEVERE]

    @property
    def high_miles(self) -> float:
        return self.miles_by_level[RiskLevel.HIGH]

    @property
    def ranking_high_miles(self) -> float:
        return self.high_miles + self.unknown_miles

    @property
    def status(self) -> RouteStatus:
        if self.no_travel_miles > 0 or self.severe_miles > 0:
            return RouteStatus.UNSAFE
        if self.high_miles > 0 or self.unknown_miles > 0:
            return RouteStatus.CAUTION
        return RouteStatus.CLEAR


def summarize(
    levels: Sequence[RiskLevel | None], stretches_m: Sequence[float], duration_s: float
) -> RouteRiskSummary:
    if len(levels) != len(stretches_m):
        raise ValueError("levels and stretches must align")
    miles = dict.fromkeys(RiskLevel, 0.0)
    unknown = 0.0
    for lvl, stretch in zip(levels, stretches_m, strict=True):
        mi = meters_to_miles(stretch)
        if lvl is None:
            unknown += mi
        else:
            miles[lvl] += mi
    known = sum(miles.values())
    total = known + unknown
    weighted_known = sum(int(lvl) * mi for lvl, mi in miles.items())
    avg = weighted_known / known if known > 0 else None
    ranking_avg = (
        (weighted_known + int(RiskLevel.HIGH) * unknown) / total
        if total > 0
        else float(max((int(lv) for lv in levels if lv is not None), default=RiskLevel.HIGH))
    )
    return RouteRiskSummary(miles, unknown, total, duration_s, avg, ranking_avg)


CriterionKey = Literal[
    "no_travel_miles", "severe_miles", "high_miles", "average_risk", "travel_time", "tie"
]


@dataclass(frozen=True, slots=True)
class Criterion:
    key: CriterionKey
    label: str
    tolerance: float
    value: Callable[[RouteRiskSummary], float]


CRITERIA: tuple[Criterion, ...] = (
    Criterion("no_travel_miles", "No Travel miles", 0.0, lambda s: s.no_travel_miles),
    Criterion("severe_miles", "Severe miles", 5.0, lambda s: s.severe_miles),
    Criterion("high_miles", "High miles", 5.0, lambda s: s.ranking_high_miles),
    Criterion("average_risk", "Average risk", 0.05, lambda s: s.ranking_average_risk),
    Criterion("travel_time", "Travel time", 0.0, lambda s: s.duration_s),
)


@dataclass(frozen=True, slots=True)
class Elimination:
    """Why a route was not recommended: it lost at `criterion`."""

    route_index: int
    criterion: CriterionKey  # "tie" when identical to the winner on every criterion
    value: float
    best_value: float


@dataclass(frozen=True, slots=True)
class Ranking:
    order: tuple[int, ...]  # route indices, best first
    winner_decided_by: CriterionKey  # criterion that left only the winner standing
    eliminations: tuple[Elimination, ...]  # one per non-winning route


def _select(
    indices: list[int], summaries: Sequence[RouteRiskSummary]
) -> tuple[int, CriterionKey, list[Elimination]]:
    alive = list(indices)
    eliminated: list[Elimination] = []
    for c in CRITERIA:
        best = min(c.value(summaries[i]) for i in alive)
        keep = [i for i in alive if c.value(summaries[i]) <= best + c.tolerance + 1e-9]
        eliminated += [
            Elimination(i, c.key, c.value(summaries[i]), best) for i in alive if i not in keep
        ]
        alive = keep
        if len(alive) == 1:
            return alive[0], c.key, eliminated
    winner = alive[0]  # exact tie on everything: keep provider order (fastest first)
    eliminated += [Elimination(i, "tie", 0.0, 0.0) for i in alive[1:]]
    return winner, "tie", eliminated


def rank(summaries: Sequence[RouteRiskSummary]) -> Ranking:
    if not summaries:
        raise ValueError("no routes to rank")
    remaining = list(range(len(summaries)))
    order: list[int] = []
    first_decided_by: CriterionKey = "tie"
    first_eliminations: list[Elimination] = []
    while remaining:
        winner, decided_by, elims = _select(remaining, summaries)
        if not order:
            first_decided_by, first_eliminations = decided_by, elims
        order.append(winner)
        remaining.remove(winner)
    return Ranking(tuple(order), first_decided_by, tuple(first_eliminations))


@dataclass(frozen=True, slots=True)
class DepartureSuggestion:
    delay_hours: int
    route_index: int
    summary: RouteRiskSummary


def find_clearing_delay(
    evaluate: Callable[[int], Sequence[RouteRiskSummary]],
    max_delay_hours: int = 48,
) -> DepartureSuggestion | None:
    """Earliest whole-hour delay at which the best route is no longer unsafe.

    `evaluate(h)` re-scores every route as if the truck left h hours later. The caller does that
    with forecasts it already holds (the ETA profile simply shifts), so this costs no API calls.
    """
    for h in range(1, max_delay_hours + 1):
        summaries = evaluate(h)
        if not summaries:
            return None
        best = rank(summaries).order[0]
        if summaries[best].status is not RouteStatus.UNSAFE:
            return DepartureSuggestion(h, best, summaries[best])
    return None
