"""Valhalla routing (truck costing). Public instance by default; set VALHALLA_URL to self-host."""

from __future__ import annotations

from collections import defaultdict
from typing import Any

from domain.eta import Maneuver, segment_durations_from_maneuvers
from domain.geo import LatLon, cumulative_distances_m, decode_polyline
from domain.units import lb_to_metric_tons
from providers.base import ProviderError, ProviderErrorKind, ProviderRoute, TruckProfile
from providers.http import request_json

_NO_ROUTE_HINTS = ("No path", "No suitable edges", "Unable to find a route")


class ValhallaRouting:
    name = "valhalla"

    def __init__(self, base_url: str) -> None:
        self.base_url = base_url.rstrip("/")

    def routes(
        self,
        origin: LatLon,
        destination: LatLon,
        truck: TruckProfile,
        *,
        via: LatLon | None = None,
        alternatives: int = 0,
    ) -> list[ProviderRoute]:
        locations: list[dict[str, Any]] = [{"lat": origin.lat, "lon": origin.lon}]
        if via is not None:
            # "through": pass the point without stopping or U-turning; it does not split the leg.
            locations.append({"lat": via.lat, "lon": via.lon, "type": "through", "radius": 2000})
        locations.append({"lat": destination.lat, "lon": destination.lon})
        body: dict[str, Any] = {
            "locations": locations,
            "costing": "truck",
            "costing_options": {
                "truck": {"weight": round(lb_to_metric_tons(truck.gross_weight_lb), 1)}
            },
            "units": "kilometers",
        }
        if alternatives and via is None:
            body["alternates"] = alternatives
        try:
            data = request_json(self.name, "POST", f"{self.base_url}/route", json=body)
        except ProviderError as exc:
            if any(h in exc.detail for h in _NO_ROUTE_HINTS):
                raise ProviderError(self.name, ProviderErrorKind.NO_ROUTE, exc.detail) from exc
            raise
        trips = [data["trip"]] + [a["trip"] for a in data.get("alternates", [])]
        return [parse_trip(t) for t in trips]


def parse_trip(trip: dict[str, Any]) -> ProviderRoute:
    points: list[LatLon] = []
    maneuvers: list[Maneuver] = []
    road_km: dict[str, float] = defaultdict(float)
    for leg in trip["legs"]:
        offset = len(points) - 1 if points else 0
        leg_points = decode_polyline(leg["shape"], 6)
        points.extend(leg_points[1:] if points else leg_points)
        for m in leg.get("maneuvers", []):
            maneuvers.append(
                Maneuver(m["begin_shape_index"] + offset, m["end_shape_index"] + offset, m["time"])
            )
            for name in m.get("street_names", [])[:1]:
                road_km[name] += m.get("length", 0.0)
    if len(points) < 2:
        raise ProviderError("valhalla", ProviderErrorKind.BAD_RESPONSE, "degenerate shape")
    cum = cumulative_distances_m(points)
    segs = segment_durations_from_maneuvers(cum, maneuvers)
    summary = trip["summary"]
    majors = tuple(n for n, _ in sorted(road_km.items(), key=lambda kv: -kv[1])[:3])
    return ProviderRoute(
        points=points,
        segment_durations_s=segs,
        distance_m=summary["length"] * 1000,
        duration_s=summary["time"],
        major_roads=majors,
        provider="valhalla",
    )
