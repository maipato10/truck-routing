"""Photon geocoder (OSM data, built for type-ahead, no key)."""

from __future__ import annotations

from typing import Any

from domain.geo import LatLon
from providers.base import Place
from providers.http import request_json


class PhotonGeocoder:
    name = "photon"

    def __init__(self, base_url: str) -> None:
        self.base_url = base_url.rstrip("/")

    def search(self, query: str, limit: int = 5) -> list[Place]:
        data = request_json(
            self.name,
            "GET",
            f"{self.base_url}/api/",
            params={"q": query, "limit": limit, "lang": "en"},
        )
        return [p for f in data.get("features", []) if (p := _place(f)) is not None]


def _place(feature: dict[str, Any]) -> Place | None:
    coords = feature.get("geometry", {}).get("coordinates")
    props = feature.get("properties", {})
    if not coords or len(coords) < 2:
        return None
    parts = [
        props.get("name")
        or " ".join(filter(None, [props.get("housenumber"), props.get("street")])),
        props.get("city") if props.get("city") != props.get("name") else None,
        props.get("state"),
        props.get("countrycode") or props.get("country"),
    ]
    label = ", ".join(dict.fromkeys(p for p in parts if p))
    return Place(label=label or "Unnamed place", position=LatLon(coords[1], coords[0]))
