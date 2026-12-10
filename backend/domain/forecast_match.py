"""Matching an arbitrary ETA to an hourly forecast series.

Rule (ADR-010): for ETA t, take hours h0 = floor(t) and h1 = h0 + 1, and use the WORST of the two
values for each variable.
* Instantaneous variables (wind, gust at the top of the hour): h0 and h1 bracket t.
* Accumulated variables (rain, snow labelled at H are the total over (H-1, H]): h1 is the
  interval containing t and h0 the interval before it.
Taking the worse of the two hedges ETA error, which is easily ±30 min on a multi-hour trip.
Interpolating would average a 60 mph gust front down to 35 mph; nearest-hour would drop it when
the ETA lands on the wrong side of the hour. Both are less safe.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from domain.risk import Conditions

ONE_HOUR = timedelta(hours=1)


@dataclass(frozen=True, slots=True)
class HourlySeries:
    """Hourly forecast for one location. start is an aware UTC datetime on the hour."""

    start: datetime
    wind_mph: Sequence[float | None]
    gust_mph: Sequence[float | None]
    rain_in_hr: Sequence[float | None]
    snow_in_hr: Sequence[float | None]

    def __len__(self) -> int:
        return len(self.wind_mph)

    @property
    def end(self) -> datetime:
        """Last valid time (inclusive)."""
        return self.start + (len(self) - 1) * ONE_HOUR


def _worst(a: float | None, b: float | None) -> float | None:
    if a is None:
        return b
    if b is None:
        return a
    return max(a, b)


def floor_hour(t: datetime) -> datetime:
    return t.replace(minute=0, second=0, microsecond=0)


def match(series: HourlySeries, t: datetime) -> Conditions | None:
    """Conditions the truck meets at t, or None when t is outside the series (unknown)."""
    if t.tzinfo is None:
        raise ValueError("t must be timezone-aware")
    i0 = int((floor_hour(t) - series.start) / ONE_HOUR)
    i1 = i0 + 1
    if i0 < 0 or i1 >= len(series):
        return None
    return Conditions(
        wind_mph=_worst(series.wind_mph[i0], series.wind_mph[i1]),
        gust_mph=_worst(series.gust_mph[i0], series.gust_mph[i1]),
        rain_in_hr=_worst(series.rain_in_hr[i0], series.rain_in_hr[i1]),
        snow_in_hr=_worst(series.snow_in_hr[i0], series.snow_in_hr[i1]),
    )
