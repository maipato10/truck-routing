"""Report the weather-API budget per search, naive vs optimised (docs/PERFORMANCE.md).

    uv run python manage.py measure_budget            # live routing (cached 6 h), no weather calls
    PROVIDER_MODE=fixture uv run python manage.py measure_budget

Naive  = one request per checkpoint per route + one per 0.1° corridor cell, no dedup, no cache.
Optimised = what plan_trip does: lattice snapping (adaptive), dedup across routes and the heatmap,
capped corridor grid, 100 locations per request.
"""

from __future__ import annotations

import math
from typing import Any

from django.core.management.base import BaseCommand

from domain.corridor import build_corridor, cells_within, corridor_buffer_m
from domain.geo import LatLon, cumulative_distances_m
from domain.sampling import sample_route
from domain.units import miles_to_meters
from providers.base import TruckProfile
from services.forecasts import CHUNK_SIZE, choose_lattice, snap
from services.registry import providers
from services.routes import plan_routes
from services.trip_planner import (
    CHECKPOINT_LOCATION_BUDGET,
    HEATMAP_MAX_CELLS,
    TRACTOR_TRAILER_TARE_LB,
)

TRIPS = {
    "Chicago → St. Louis (~300 mi)": (LatLon(41.8781, -87.6298), LatLon(38.6270, -90.1994)),
    "Los Angeles → New York (~2,800 mi)": (LatLon(34.0522, -118.2437), LatLon(40.7128, -74.0060)),
}


class Command(BaseCommand):
    help = "Print external weather-call counts per search, naive vs optimised."

    def handle(self, *args: Any, **options: Any) -> None:  # noqa: ARG002
        truck = TruckProfile(TRACTOR_TRAILER_TARE_LB + 40_000)
        rows = [
            "| Trip | Interval | Checkpoints (3 routes) | Naive requests | Optimised locations | Optimised requests | Lattice |",
            "|---|---|---|---|---|---|---|",
        ]
        for name, (o, d) in TRIPS.items():
            rs = plan_routes(providers().routing, o, d, truck)
            buffer_m = corridor_buffer_m(o, d)
            naive_cells = len(cells_within([r.points for r in rs.routes], 0.1, buffer_m))
            corridor = build_corridor([r.points for r in rs.routes], buffer_m, HEATMAP_MAX_CELLS)
            for interval in (10, 25, 50):
                positions = [
                    s.position
                    for r in rs.routes
                    for s in sample_route(
                        r.points, cumulative_distances_m(r.points), miles_to_meters(interval)
                    )
                ]
                lattice = choose_lattice(positions, CHECKPOINT_LOCATION_BUDGET)
                keys = {snap(p, lattice) for p in positions} | set(corridor.cells)
                naive = len(positions) + naive_cells
                rows.append(
                    f"| {name} | {interval} mi | {len(positions)} | {naive:,} | {len(keys)} | "
                    f"{math.ceil(len(keys) / CHUNK_SIZE)} | {lattice}° / heatmap {corridor.cell_deg}° ({len(corridor.cells)} cells) |"
                )
        self.stdout.write("\n".join(rows))
