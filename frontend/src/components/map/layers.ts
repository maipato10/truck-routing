import type { ExpressionSpecification, LayerSpecification } from "maplibre-gl";
import type { Route, TripPlan } from "@/api/types";
import type { LngLat } from "@/lib/geo";
import { RISK, RISK_LEVELS } from "@/lib/risk";

/** Source ids, layer ids and layer specs: the map's static structure, created once. */
export const SRC = { heat: "heat", routes: "routes", checkpoints: "checkpoints", trucks: "trucks" } as const;

const FONT = ["Noto Sans Bold"];

/** Route line colours: identity comes from the A/B/C tags; colour only says "selected or not". */
export const ROUTE_SELECTED = "#0b3d91";
export const ROUTE_OTHER = "#8b94a3";

/** feature-state `lvl` (−1 unknown, 0–4) → risk colour. Built from the shared RISK table. */
const heatColor: ExpressionSpecification = [
  "match",
  ["coalesce", ["feature-state", "lvl"], -1],
  ...RISK_LEVELS.flatMap((lvl, i) => [i, RISK[lvl].color]),
  RISK.unknown.color,
] as unknown as ExpressionSpecification;

export const LAYERS: LayerSpecification[] = [
  {
    id: "heat-fill",
    type: "fill",
    source: SRC.heat,
    paint: {
      "fill-color": heatColor,
      "fill-opacity": [
        "match",
        ["coalesce", ["feature-state", "lvl"], -1],
        -1,
        0.18,
        0,
        0.07,
        0.5,
      ] as unknown as ExpressionSpecification,
      "fill-antialias": false,
    },
  },
  // Routes: the selected route (the recommended one until the user picks another) is one strong
  // navy line drawn on top; the alternatives are thinner grey lines. Names are HTML tags pinned to
  // each line (see TripMap), so they are always readable and never hidden by label collisions.
  {
    id: "routes-casing",
    type: "line",
    source: SRC.routes,
    layout: { "line-join": "round", "line-cap": "round", "line-sort-key": ["get", "order"] },
    paint: {
      "line-color": "#ffffff",
      "line-width": [
        "interpolate",
        ["linear"],
        ["zoom"],
        3,
        ["case", ["get", "selected"], 9, 6],
        8,
        ["case", ["get", "selected"], 13, 9],
      ],
    },
  },
  {
    id: "routes-line",
    type: "line",
    source: SRC.routes,
    layout: { "line-join": "round", "line-cap": "round", "line-sort-key": ["get", "order"] },
    paint: {
      "line-color": ["case", ["get", "selected"], ROUTE_SELECTED, ROUTE_OTHER],
      "line-width": [
        "interpolate",
        ["linear"],
        ["zoom"],
        3,
        ["case", ["get", "selected"], 5, 3],
        8,
        ["case", ["get", "selected"], 8, 5],
      ],
    },
  },
  // Checkpoints: small at country zoom so they do not bury the lines. On the selected route, risky
  // checkpoints (Moderate and worse, or Unknown) stay large and lettered at every zoom; Low ones
  // get their letter once zoomed in. Other routes show small dots only.
  {
    id: "checkpoints-circle",
    type: "circle",
    source: SRC.checkpoints,
    layout: { "circle-sort-key": ["case", ["get", "selectedRoute"], ["+", 10, ["get", "rank"]], ["get", "rank"]] },
    paint: {
      "circle-color": ["get", "color"],
      "circle-radius": [
        "interpolate",
        ["linear"],
        ["zoom"],
        3,
        ["case", ["get", "selectedRoute"], ["case", ["get", "risky"], 7, 2], ["case", ["get", "risky"], 4, 1.5]],
        8,
        ["case", ["get", "selectedRoute"], ["case", ["get", "risky"], 10, 8], ["case", ["get", "risky"], 6, 4]],
      ],
      "circle-stroke-color": "#111111",
      "circle-stroke-width": [
        "interpolate",
        ["linear"],
        ["zoom"],
        3,
        ["case", ["get", "risky"], 1.5, 0],
        7,
        ["case", ["get", "selectedRoute"], 1.5, 0.5],
      ],
    },
  },
  {
    id: "checkpoints-letter",
    type: "symbol",
    source: SRC.checkpoints,
    filter: ["==", ["get", "selectedRoute"], true],
    layout: {
      "text-field": ["get", "letter"],
      "text-font": FONT,
      "text-size": 10,
      "text-allow-overlap": true,
      "text-ignore-placement": true,
    },
    paint: {
      "text-color": ["get", "onColor"],
      "text-opacity": ["step", ["zoom"], ["case", ["get", "risky"], 1, 0], 6.5, 1],
    },
  },
  {
    id: "trucks-dot",
    type: "circle",
    source: SRC.trucks,
    paint: {
      "circle-radius": 11,
      "circle-color": "#0b1d3a",
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 2.5,
    },
  },
  {
    id: "trucks-label",
    type: "symbol",
    source: SRC.trucks,
    layout: {
      "text-field": ["get", "rid"],
      "text-font": FONT,
      "text-size": 12,
      "text-allow-overlap": true,
      "text-ignore-placement": true,
    },
    paint: { "text-color": "#ffffff" },
  },
];

/** `coords` = decoded geometry per route (decode once per plan with decodeRoute). */
export function routesGeoJSON(
  plan: TripPlan,
  coords: readonly LngLat[][],
  selectedRouteId: string | null,
): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  return {
    type: "FeatureCollection",
    features: plan.routes.map((r, i) => {
      const selected = r.id === selectedRouteId;
      const recommended = r.id === plan.recommendation.route_id;
      return {
        type: "Feature",
        properties: { rid: r.id, selected, recommended, order: selected ? 2 : recommended ? 1 : 0 },
        geometry: { type: "LineString", coordinates: coords[i] ?? [] },
      };
    }),
  };
}

export function checkpointsGeoJSON(
  plan: TripPlan,
  selectedRouteId: string | null,
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: "FeatureCollection",
    features: plan.routes.flatMap((r: Route) =>
      r.checkpoints.map((c) => ({
        type: "Feature" as const,
        properties: {
          rid: r.id,
          idx: c.index,
          color: RISK[c.level].color,
          onColor: RISK[c.level].onColor,
          letter: RISK[c.level].letter,
          rank: RISK[c.level].rank + 1, // unknown 0 … no travel 5: worse markers draw on top
          risky: c.level !== "low",
          selectedRoute: r.id === selectedRouteId,
        },
        geometry: { type: "Point" as const, coordinates: [c.lon, c.lat] },
      })),
    ),
  };
}

export function planBounds(plan: TripPlan): [[number, number], [number, number]] {
  let w = 180;
  let s = 90;
  let e = -180;
  let n = -90;
  for (const r of plan.routes) {
    w = Math.min(w, r.bbox[0]);
    s = Math.min(s, r.bbox[1]);
    e = Math.max(e, r.bbox[2]);
    n = Math.max(n, r.bbox[3]);
  }
  return [
    [w, s],
    [e, n],
  ];
}
