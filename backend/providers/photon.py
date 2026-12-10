"""Photon geocoder (OSM data, built for type-ahead, no key).

Plain Photon ranks every match on the planet, and street names win for partial words: "Dall"
returns "D Alley" streets before Dallas. For a US truck planner the search is narrowed:

* US only: a bounding box that covers the 50 states (it also clips bits of Canada and Mexico, so
  results are filtered on country code as well).
* Partial words and place names search cities first. Text with a digit ("1600 Main St Dallas")
  also searches house numbers and streets.
* Places with the same label (OSM often stores one place as several objects) are shown once.
* If the city search finds nothing (a landmark, a port, a small locality), search every layer.
"""

from __future__ import annotations

import re
from typing import Any

from domain.geo import LatLon
from providers.base import Place
from providers.http import request_json

US_BBOX = "-170,18,-66,72"  # min lon, min lat, max lon, max lat: Hawaii to Maine, Alaska included
PLACE_LAYERS = ["city"]
ADDRESS_LAYERS = ["house", "street", "city"]
_HAS_DIGIT = re.compile(r"\d")


class PhotonGeocoder:
    name = "photon"

    def __init__(self, base_url: str) -> None:
        self.base_url = base_url.rstrip("/")

    def search(self, query: str, limit: int = 5) -> list[Place]:
        layers = ADDRESS_LAYERS if _HAS_DIGIT.search(query) else PLACE_LAYERS
        places = self._search(query, limit, layers)
        if not places:
            places = self._search(query, limit, None)
        return places

    def _search(self, query: str, limit: int, layers: list[str] | None) -> list[Place]:
        params: dict[str, Any] = {
            "q": query,
            # The country filter below drops some results: ask for extra, then trim.
            "limit": limit * 2,
            "lang": "en",
            "bbox": US_BBOX,
        }
        if layers:
            params["layer"] = layers
        data = request_json(self.name, "GET", f"{self.base_url}/api/", params=params)
        places: dict[str, Place] = {}  # by label: OSM often has the same place as several objects
        for f in data.get("features", []):
            if _is_us(f) and (p := _place(f)) is not None:
                places.setdefault(p.label, p)
        return list(places.values())[:limit]


def _is_us(feature: dict[str, Any]) -> bool:
    return str(feature.get("properties", {}).get("countrycode", "")).upper() == "US"


def _place(feature: dict[str, Any]) -> Place | None:
    coords = feature.get("geometry", {}).get("coordinates")
    props = feature.get("properties", {})
    if not coords or len(coords) < 2:
        return None
    street = " ".join(filter(None, [props.get("housenumber"), props.get("street")]))
    parts = [
        props.get("name") or street,
        props.get("city") if props.get("city") != props.get("name") else None,
        props.get("state"),
    ]
    label = ", ".join(dict.fromkeys(p for p in parts if p))
    return Place(label=label or "Unnamed place", position=LatLon(coords[1], coords[0]))
