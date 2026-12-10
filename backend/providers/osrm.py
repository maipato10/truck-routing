"""OSRM fallback routing. The public demo has a car profile only, so speeds are capped at truck speed."""

from __future__ import annotations

from typing import Any

from domain.geo import LatLon, decode_polyline
from domain.units import METERS_PER_MILE
from providers.base import ProviderError, ProviderErrorKind, ProviderRoute, TruckProfile
from providers.http import request_json

TRUCK_MAX_SPEED_MPS = 65 * METERS_PER_MILE / 3600  # most US states cap heavy trucks at 55–70 mph


class OsrmRouting:
    name = "osrm"

    def __init__(self, base_url: str) -> None:
        self.base_url = base_url.rstrip("/")

    def routes(
        self,
        origin: LatLon,
        destination: LatLon,
        truck: TruckProfile,  # noqa: ARG002 - OSRM demo has no truck profile
        *,
        via: LatLon | None = None,
        alternatives: int = 0,
    ) -> list[ProviderRoute]:
        coords = [origin, *([via] if via else []), destination]
        path = ";".join(f"{p.lon:.6f},{p.lat:.6f}" for p in coords)
        params = {
            "overview": "full",
            "geometries": "polyline6",
            "annotations": "duration,distance",
            "steps": "true",
            "alternatives": str(alternatives) if alternatives and not via else "false",
        }
        data = request_json(
            self.name, "GET", f"{self.base_url}/route/v1/driving/{path}", params=params
        )
        if data.get("code") != "Ok":
            raise ProviderError(self.name, ProviderErrorKind.NO_ROUTE, str(data.get("code")))
        return [parse_route(r) for r in data["routes"]]


def parse_route(route: dict[str, Any]) -> ProviderRoute:
    points = decode_polyline(route["geometry"], 6)
    durations: list[float] = []
    roads: dict[str, float] = {}
    for leg in route["legs"]:
        ann = leg["annotation"]
        for d, dist in zip(ann["duration"], ann["distance"], strict=True):
            durations.append(max(d, dist / TRUCK_MAX_SPEED_MPS))
        for step in leg.get("steps", []):
            name = step.get("ref") or step.get("name")
            if name:
                roads[name] = roads.get(name, 0.0) + step.get("distance", 0.0)
    if len(durations) != len(points) - 1:
        raise ProviderError("osrm", ProviderErrorKind.BAD_RESPONSE, "annotation length mismatch")
    majors = tuple(
        n.split(";")[0].strip() for n, _ in sorted(roads.items(), key=lambda kv: -kv[1])[:3]
    )
    return ProviderRoute(
        points=points,
        segment_durations_s=durations,
        distance_m=route["distance"],
        duration_s=sum(durations),
        major_roads=majors,
        provider="osrm",
    )
