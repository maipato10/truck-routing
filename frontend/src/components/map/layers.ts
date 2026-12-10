import type { ExpressionSpecification, LayerSpecification } from "maplibre-gl";
import type { Route, TripPlan } from "@/api/types";
import { decodeRoute } from "@/lib/geo";
import { RISK, RISK_LEVELS } from "@/lib/risk";

/** Source ids, layer ids and layer specs: the map's static structure, created once. */
export const SRC = { heat: "heat", routes: "routes", checkpoints: "checkpoints", trucks: "trucks" } as const;

const FONT = ["Noto Sans Bold"];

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
  {
    id: "routes-casing",
    type: "line",
    source: SRC.routes,
    layout: { "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": "#ffffff",
      "line-width": ["case", ["boolean", ["feature-state", "selected"], false], 11, 7],
    },
  },
  {
    id: "routes-line",
    type: "line",
    source: SRC.routes,
    layout: { "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": ["case", ["boolean", ["get", "recommended"], false], "#0b3d91", "#5b6472"],
      "line-width": ["case", ["boolean", ["feature-state", "selected"], false], 6, 3.5],
      "line-opacity": ["case", ["boolean", ["feature-state", "selected"], false], 1, 0.75],
    },
  },
  {
    id: "routes-label",
    type: "symbol",
    source: SRC.routes,
    layout: {
      "symbol-placement": "line",
      "symbol-spacing": 280,
      "text-field": ["get", "name"],
      "text-font": FONT,
      "text-size": 13,
      "text-allow-overlap": false,
    },
    paint: { "text-color": "#0b1d3a", "text-halo-color": "#ffffff", "text-halo-width": 2 },
  },
  {
    id: "checkpoints-circle",
    type: "circle",
    source: SRC.checkpoints,
    paint: {
      "circle-color": ["get", "color"],
      "circle-radius": ["case", ["get", "selectedRoute"], 8, 4],
      "circle-stroke-color": "#111111",
      "circle-stroke-width": ["case", ["get", "selectedRoute"], 1.5, 0.75],
      "circle-opacity": ["case", ["get", "selectedRoute"], 1, 0.65],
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
    paint: { "text-color": ["get", "onColor"] },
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

export function routesGeoJSON(plan: TripPlan): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  return {
    type: "FeatureCollection",
    features: plan.routes.map((r) => ({
      type: "Feature",
      properties: { rid: r.id, name: `Route ${r.id}`, recommended: r.id === plan.recommendation.route_id },
      geometry: { type: "LineString", coordinates: decodeRoute(r.geometry) },
    })),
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
