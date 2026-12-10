"""Cold vs cached plan latency and payload size, in-process (docs/PERFORMANCE.md §2).

    cd backend && uv run python scripts/latency.py

Uses whatever providers the environment selects (live by default). Run it twice for a warm cache.
"""

from __future__ import annotations

import gzip
import json
import os
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

import django

django.setup()

from django.test import Client  # noqa: E402

TRIPS = {
    "Chicago → St. Louis": (
        {"label": "Chicago", "lat": 41.8781, "lon": -87.6298},
        {"label": "St. Louis", "lat": 38.627, "lon": -90.1994},
        "America/Chicago",
    ),
    "Los Angeles → New York": (
        {"label": "Los Angeles", "lat": 34.0522, "lon": -118.2437},
        {"label": "New York", "lat": 40.7128, "lon": -74.006},
        "America/Los_Angeles",
    ),
}


def main() -> None:
    client = Client()
    for name, (origin, destination, tz) in TRIPS.items():
        departure = (datetime.now(ZoneInfo(tz)) + timedelta(hours=1)).strftime("%Y-%m-%dT%H:00")
        for interval, label in (
            (25, "cold"),
            (25, "cached"),
            (10, "interval changed"),
            (10, "cached"),
        ):
            body = {
                "origin": origin,
                "destination": destination,
                "departure_local": departure,
                "load_lb": 40000,
                "interval_mi": interval,
            }
            t0 = time.perf_counter()
            resp = client.post(
                "/api/trips/plan",
                data=json.dumps(body),
                content_type="application/json",
                HTTP_ACCEPT_ENCODING="gzip",
            )
            elapsed_ms = (time.perf_counter() - t0) * 1000
            raw = (
                gzip.decompress(resp.content)
                if resp.get("Content-Encoding") == "gzip"
                else resp.content
            )
            meta = json.loads(raw)["meta"]
            calls = meta["external_calls"]
            print(
                f"{name} {interval} mi {label}: {elapsed_ms:.0f} ms; server {meta['timings_ms']}; "
                f"calls {calls['by_provider']}; new weather locations {calls['weather_locations_requested']}, "
                f"cache hits {calls['weather_cache_hits']}; JSON {len(raw) / 1024:.0f} KB, "
                f"gzip {len(resp.content) / 1024:.0f} KB"
            )


if __name__ == "__main__":
    main()
