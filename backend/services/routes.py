"""Three genuinely distinct routes (ADR-012).

1. Ask the primary provider for the fastest route plus 2 alternatives (one call).
2. Keep candidates greedily, fastest first, if their similarity to every kept route is below
   `DISTINCT_BELOW`.
3. While fewer than 3 are kept, route through a via-point offset perpendicular to the straight
   origin→destination line at the trip midpoint. Try each side at 15 % then 30 % of the trip
   length. Accept a candidate only if it is distinct and not absurd (≤ MAX_DETOUR × the fastest
   duration). Stop as soon as 3 are kept, which bounds the extra calls at 4.
4. If the primary provider fails outright, the next provider (OSRM) is tried with the same steps.
Routes are cached for 6 hours per (origin, destination, weight class): roads do not change
hourly, so a driver who adjusts the departure time or interval does not re-route.
"""

from __future__ import annotations

import logging
import math
from dataclasses import dataclass, field

from django.core.cache import cache

from domain.geo import LatLon, haversine_m, interpolate
from domain.similarity import similarity
from providers.base import (
    ProviderError,
    ProviderErrorKind,
    ProviderRoute,
    RoutingProvider,
    TruckProfile,
)

logger = logging.getLogger(__name__)

TARGET_ROUTES = 3
DISTINCT_BELOW = 0.80
MAX_DETOUR = 1.6
VIA_OFFSETS = (0.15, -0.15, 0.30, -0.30)
ROUTE_CACHE_TTL_S = 6 * 3600
_CACHE_VERSION = "v2"  # bump when cached RouteSet contents (e.g. note wording) change


@dataclass
class RouteSet:
    routes: list[ProviderRoute]
    similarities: list[list[float]]  # pairwise, symmetric
    provider: str
    notes: list[str] = field(default_factory=list)
    from_cache: bool = False


def _cache_key(
    origin: LatLon, dest: LatLon, truck: TruckProfile, providers: tuple[RoutingProvider, ...]
) -> str:
    weight_class = int(truck.gross_weight_lb // 5000)
    chain = "+".join(p.name for p in providers)
    return (
        f"rt:{_CACHE_VERSION}:{chain}:{origin.lat:.4f},{origin.lon:.4f}:"
        f"{dest.lat:.4f},{dest.lon:.4f}:{weight_class}"
    )


def via_point(origin: LatLon, dest: LatLon, offset_fraction: float) -> LatLon:
    """Point at the trip midpoint, displaced perpendicular to the trip by offset × trip length."""
    mid = interpolate(origin, dest, 0.5)
    k = math.cos(math.radians(mid.lat))  # metres per degree of lon shrink with latitude
    dx, dy = (dest.lon - origin.lon) * k, dest.lat - origin.lat
    norm = math.hypot(dx, dy) or 1.0
    # unit normal (-dy, dx) in the local metric, scaled by offset × length (in degrees of latitude)
    length_deg = haversine_m(origin, dest) / 111_195
    nx, ny = -dy / norm, dx / norm
    return LatLon(
        mid.lat + ny * offset_fraction * length_deg,
        mid.lon + nx * offset_fraction * length_deg / max(k, 0.05),
    )


def _select_distinct(
    candidates: list[ProviderRoute], kept: list[ProviderRoute], fastest_s: float
) -> None:
    for c in candidates:
        if len(kept) >= TARGET_ROUTES:
            return
        if kept and c.duration_s > MAX_DETOUR * fastest_s:
            continue
        if all(similarity(c.points, k.points) < DISTINCT_BELOW for k in kept):
            kept.append(c)


def _add_via_routes(
    provider: RoutingProvider,
    origin: LatLon,
    dest: LatLon,
    truck: TruckProfile,
    kept: list[ProviderRoute],
    fastest_s: float,
) -> None:
    for offset in VIA_OFFSETS:
        if len(kept) >= TARGET_ROUTES:
            return
        try:
            via = provider.routes(origin, dest, truck, via=via_point(origin, dest, offset))
        except ProviderError as exc:
            logger.info("via-point route failed (%s, %s): %s", provider.name, offset, exc)
            if exc.kind is not ProviderErrorKind.NO_ROUTE:
                return  # limits / outages affect every offset alike: stop spending calls
            continue
        _select_distinct(via, kept, fastest_s)


def _plan_with(
    providers: tuple[RoutingProvider, ...], origin: LatLon, dest: LatLon, truck: TruckProfile
) -> RouteSet:
    """providers[0] supplies the main candidates; via-points fall through to later providers."""
    primary = providers[0]
    candidates = primary.routes(origin, dest, truck, alternatives=TARGET_ROUTES - 1)
    if not candidates:
        raise ProviderError(primary.name, ProviderErrorKind.NO_ROUTE, "no routes returned")
    kept: list[ProviderRoute] = []
    fastest_s = candidates[0].duration_s
    _select_distinct(candidates, kept, fastest_s)
    provided = len(kept)
    for provider in providers:
        if len(kept) >= TARGET_ROUTES:
            break
        _add_via_routes(provider, origin, dest, truck, kept, fastest_s)
    notes: list[str] = []
    if len(kept) > provided:
        added = len(kept) - provided
        notes.append(
            f"The route planner found {provided} clearly different road(s), so {added} more "
            f"{'was' if added == 1 else 'were'} added by steering it through a different area."
        )
    if len(kept) < TARGET_ROUTES:
        notes.append(
            f"Only {len(kept)} clearly different road(s) exist without a long detour (more than "
            f"{MAX_DETOUR - 1:.0%} longer than the fastest), so near-copies were left out."
        )
    sims = [[similarity(a.points, b.points) if a is not b else 1.0 for b in kept] for a in kept]
    return RouteSet(kept, sims, primary.name, notes)


def _fallback_note(exc: ProviderError) -> str:
    why = (
        "This trip is too long for the truck route planner"
        if "distance limit" in exc.detail
        else "The truck route planner is not responding"
    )
    return (
        f"{why}, so a general road planner was used. It does not check truck restrictions "
        "(low bridges, weight limits): confirm the road with your truck GPS."
    )


def plan_routes(
    providers: tuple[RoutingProvider, ...], origin: LatLon, dest: LatLon, truck: TruckProfile
) -> RouteSet:
    key = _cache_key(origin, dest, truck, providers)
    hit: RouteSet | None = cache.get(key)
    if hit is not None:
        hit.from_cache = True
        return hit
    errors: list[ProviderError] = []
    for i in range(len(providers)):
        try:
            result = _plan_with(providers[i:], origin, dest, truck)
        except ProviderError as exc:
            errors.append(exc)
            if exc.kind is ProviderErrorKind.NO_ROUTE:
                break  # another router will not find a road that does not exist
            continue
        if i > 0:
            result.notes.insert(0, _fallback_note(errors[0]))
        cache.set(key, result, ROUTE_CACHE_TTL_S)
        return result
    raise errors[-1] if errors else ProviderError("routing", ProviderErrorKind.UPSTREAM)
