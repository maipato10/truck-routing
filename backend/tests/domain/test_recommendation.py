from __future__ import annotations

import pytest

from domain.recommendation import (
    RouteRiskSummary,
    RouteStatus,
    find_clearing_delay,
    rank,
    summarize,
)
from domain.risk import RiskLevel
from domain.units import miles_to_meters

L, M, H, S, N = (
    RiskLevel.LOW,
    RiskLevel.MODERATE,
    RiskLevel.HIGH,
    RiskLevel.SEVERE,
    RiskLevel.NO_TRAVEL,
)


def route(
    *,
    low: float = 0,
    mod: float = 0,
    high: float = 0,
    severe: float = 0,
    nt: float = 0,
    unknown: float = 0,
    hours: float = 5,
) -> RouteRiskSummary:
    parts = [(L, low), (M, mod), (H, high), (S, severe), (N, nt), (None, unknown)]
    levels = [lvl for lvl, mi in parts if mi > 0]
    stretches = [miles_to_meters(mi) for _, mi in parts if mi > 0]
    return summarize(levels, stretches, hours * 3600)


def test_summary_mile_weighted_average() -> None:
    s = route(low=90, severe=10)
    assert s.total_miles == pytest.approx(100)
    assert s.average_risk == pytest.approx(0.3)  # (0*90 + 3*10) / 100
    assert s.status is RouteStatus.UNSAFE


def test_unknown_counts_as_high_for_ranking_only() -> None:
    s = route(low=50, unknown=50)
    assert s.average_risk == pytest.approx(0.0)  # displayed: known miles only
    assert s.ranking_average_risk == pytest.approx(1.0)  # (0*50 + 2*50)/100
    assert s.ranking_high_miles == pytest.approx(50)
    assert s.status is RouteStatus.CAUTION


def test_all_unknown() -> None:
    s = route(unknown=100)
    assert s.average_risk is None
    assert s.ranking_average_risk == pytest.approx(2.0)


@pytest.mark.parametrize(
    ("routes", "winner", "decided_by"),
    [
        # 1. No Travel first, even against many Severe miles
        ([route(nt=10, low=90), route(severe=60, low=40)], 1, "no_travel_miles"),
        # 2. Severe beats High
        ([route(severe=20, low=80), route(high=80, low=20)], 1, "severe_miles"),
        # 3. High miles
        ([route(high=30, low=70), route(high=10, mod=90)], 1, "high_miles"),
        # 4. Average risk
        ([route(mod=100), route(mod=20, low=80)], 1, "average_risk"),
        # 5. Travel time
        ([route(low=100, hours=6), route(low=100, hours=5)], 1, "travel_time"),
        # 1 Severe mile is within the 5-mile tolerance and average risk is within 0.05,
        # so 3 hours faster wins ("is 0.3 Severe miles worse than 3 hours?" no)
        ([route(severe=1, low=199, hours=4), route(low=200, hours=7)], 0, "travel_time"),
        # Within the Severe tolerance, but the average risk still separates them
        ([route(severe=4, low=96, hours=4), route(low=100, hours=7)], 1, "average_risk"),
        # 6 Severe miles more is outside the tolerance
        ([route(severe=6, low=94, hours=4), route(low=100, hours=7)], 1, "severe_miles"),
        # Unknown miles never make a route look safer than a known one
        ([route(unknown=40, low=60, hours=4), route(high=20, low=80, hours=5)], 1, "high_miles"),
    ],
)
def test_ranking_order(routes: list[RouteRiskSummary], winner: int, decided_by: str) -> None:
    r = rank(routes)
    assert r.order[0] == winner
    assert r.winner_decided_by == decided_by


def test_full_order_and_eliminations() -> None:
    a = route(severe=50, low=50, hours=3)
    b = route(low=100, hours=6)
    c = route(high=40, low=60, hours=4)
    r = rank([a, b, c])
    assert r.order == (1, 2, 0)
    elims = {e.route_index: e for e in r.eliminations}
    assert elims[0].criterion == "severe_miles"
    assert elims[0].value == pytest.approx(50)
    assert elims[2].criterion == "high_miles"


def test_exact_tie_keeps_provider_order() -> None:
    r = rank([route(low=100), route(low=100)])
    assert r.order == (0, 1)
    assert r.winner_decided_by == "tie"
    assert r.eliminations[0].criterion == "tie"


def test_tolerance_elimination_is_transitive() -> None:
    # Severe 1 / 0 / 6: 6 is out (> 0 + 5) and 1 survives with 0. A pairwise epsilon comparator
    # would say 1≈0 and 1≈6 but 0<6, which is intransitive.
    rs = [
        route(severe=1, low=199, hours=3),
        route(low=200, hours=9),
        route(severe=6, low=194, hours=1),
    ]
    r = rank(rs)
    assert r.order[0] == 0  # same tier as route 1 on severe, then faster
    assert {e.route_index: e.criterion for e in r.eliminations}[2] == "severe_miles"


def test_single_route() -> None:
    assert rank([route(low=10)]).order == (0,)


def test_find_clearing_delay() -> None:
    def evaluate(h: int) -> list[RouteRiskSummary]:
        if h < 5:
            return [route(severe=10, low=90), route(nt=5, low=95)]
        return [route(high=2, low=198, hours=5), route(low=200, hours=9)]

    s = find_clearing_delay(evaluate)
    assert s is not None
    assert s.delay_hours == 5
    assert s.route_index == 0  # within the High and average tolerances, and faster


def test_never_clears() -> None:
    assert find_clearing_delay(lambda _h: [route(severe=10, low=90)], max_delay_hours=6) is None
