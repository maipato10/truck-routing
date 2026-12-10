"""Geodesic primitives: distance, interpolation, polyline codec and simplification.

Distances use the haversine formula on a sphere of mean Earth radius. Compared with WGS-84 geodesics
the error is at most about 0.5 %. That is far below routing and forecast uncertainty, and haversine is
about 20 times cheaper than Vincenty, which matters for 50k-vertex polylines.
"""

from __future__ import annotations

import math
from bisect import bisect_right
from collections.abc import Sequence
from dataclasses import dataclass

EARTH_RADIUS_M = 6_371_008.8


@dataclass(frozen=True, slots=True)
class LatLon:
    lat: float
    lon: float


def haversine_m(a: LatLon, b: LatLon) -> float:
    """Great-circle distance in metres."""
    phi1, phi2 = math.radians(a.lat), math.radians(b.lat)
    dphi = phi2 - phi1
    dlmb = math.radians(b.lon - a.lon)
    h = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlmb / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(h)))


def cumulative_distances_m(points: Sequence[LatLon]) -> list[float]:
    """cum[i] = road distance from points[0] to points[i]. O(n)."""
    cum = [0.0] * len(points)
    for i in range(1, len(points)):
        cum[i] = cum[i - 1] + haversine_m(points[i - 1], points[i])
    return cum


def interpolate(a: LatLon, b: LatLon, fraction: float) -> LatLon:
    """Point at `fraction` of the way from a to b.

    Linear in lat/lon. Polyline segments from a router are at most a few hundred metres long, so the
    difference from true great-circle interpolation is millimetres. Antimeridian crossings are out of
    scope (North American trucking).
    """
    return LatLon(a.lat + (b.lat - a.lat) * fraction, a.lon + (b.lon - a.lon) * fraction)


def locate(cum: Sequence[float], distance_m: float) -> tuple[int, float]:
    """Find the segment containing `distance_m`. Returns (segment start index, fraction). O(log n)."""
    if len(cum) < 2 or distance_m <= 0:
        return 0, 0.0
    if distance_m >= cum[-1]:
        return len(cum) - 2, 1.0
    i = bisect_right(cum, distance_m) - 1
    seg = cum[i + 1] - cum[i]
    return i, (distance_m - cum[i]) / seg if seg > 0 else 0.0


def point_at(points: Sequence[LatLon], cum: Sequence[float], distance_m: float) -> LatLon:
    if len(points) == 1:
        return points[0]
    i, f = locate(cum, distance_m)
    return interpolate(points[i], points[i + 1], f)


def value_at(cum: Sequence[float], values: Sequence[float], distance_m: float) -> float:
    """Linearly interpolate a per-vertex quantity (e.g. cumulative seconds) at a distance."""
    if len(values) == 1:
        return values[0]
    i, f = locate(cum, distance_m)
    return values[i] + (values[i + 1] - values[i]) * f


# Encoded polyline (Google algorithm), used by both Valhalla and OSRM.


def decode_polyline(encoded: str, precision: int = 6) -> list[LatLon]:
    factor = 10**precision
    coords: list[LatLon] = []
    index = lat = lon = 0
    length = len(encoded)
    while index < length:
        deltas: list[int] = []
        for _ in range(2):
            shift = result = 0
            while True:
                byte = ord(encoded[index]) - 63
                index += 1
                result |= (byte & 0x1F) << shift
                shift += 5
                if byte < 0x20:
                    break
            deltas.append(~(result >> 1) if result & 1 else result >> 1)
        lat += deltas[0]
        lon += deltas[1]
        coords.append(LatLon(lat / factor, lon / factor))
    return coords


def encode_polyline(points: Sequence[LatLon], precision: int = 5) -> str:
    factor = 10**precision
    out: list[str] = []
    prev_lat = prev_lon = 0
    for p in points:
        lat, lon = round(p.lat * factor), round(p.lon * factor)
        for delta in (lat - prev_lat, lon - prev_lon):
            value = ~(delta << 1) if delta < 0 else delta << 1
            while value >= 0x20:
                out.append(chr((0x20 | (value & 0x1F)) + 63))
                value >>= 5
            out.append(chr(value + 63))
        prev_lat, prev_lon = lat, lon
    return "".join(out)


def simplify(points: Sequence[LatLon], tolerance_m: float) -> list[LatLon]:
    """Ramer–Douglas–Peucker, iterative (no recursion limit on 50k-point routes).

    Uses a local equirectangular projection, which is accurate at the tolerances used for display
    (tens of metres). Average O(n log n), worst case O(n^2). Only for display geometry: every
    computation runs on the full-resolution polyline.
    """
    n = len(points)
    if n <= 2:
        return list(points)
    lat0 = math.radians(points[n // 2].lat)
    kx = math.cos(lat0) * EARTH_RADIUS_M * math.pi / 180
    ky = EARTH_RADIUS_M * math.pi / 180
    xs = [p.lon * kx for p in points]
    ys = [p.lat * ky for p in points]
    keep = [False] * n
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    tol2 = tolerance_m * tolerance_m
    while stack:
        start, end = stack.pop()
        ax, ay, bx, by = xs[start], ys[start], xs[end], ys[end]
        dx, dy = bx - ax, by - ay
        seg2 = dx * dx + dy * dy
        best_i, best_d2 = -1, tol2
        for i in range(start + 1, end):
            px, py = xs[i] - ax, ys[i] - ay
            if seg2 == 0:
                d2 = px * px + py * py
            else:
                t = max(0.0, min(1.0, (px * dx + py * dy) / seg2))
                ex, ey = px - t * dx, py - t * dy
                d2 = ex * ex + ey * ey
            if d2 > best_d2:
                best_i, best_d2 = i, d2
        if best_i != -1:
            keep[best_i] = True
            stack.append((start, best_i))
            stack.append((best_i, end))
    return [p for p, k in zip(points, keep, strict=True) if k]
