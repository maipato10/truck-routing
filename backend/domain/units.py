"""Unit conversions.

Every quantity inside the domain is SI-like and fixed: metres, seconds and aware UTC datetimes.
The only exceptions are the risk inputs, which stay in the spec's units (mph, in/hr) so the rule
tables read exactly like the spec. Conversions happen here and nowhere else.
"""

from __future__ import annotations

METERS_PER_MILE = 1609.344
SECONDS_PER_HOUR = 3600
LB_PER_METRIC_TON = 2204.62262


def miles_to_meters(miles: float) -> float:
    return miles * METERS_PER_MILE


def meters_to_miles(meters: float) -> float:
    return meters / METERS_PER_MILE


def lb_to_metric_tons(lb: float) -> float:
    return lb / LB_PER_METRIC_TON
