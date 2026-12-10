import type { Heatmap } from "@/api/types";

export const HEATMAP_LAYERS = ["combined", "wind", "rain", "snow"] as const;
export type HeatmapLayer = (typeof HEATMAP_LAYERS)[number];

export const HEATMAP_LAYER_LABELS: Record<HeatmapLayer, string> = {
  combined: "All weather",
  wind: "Wind",
  rain: "Rain",
  snow: "Snow",
};

/** Cell polygons, built once per search. Feature id = cell index (for feature-state). */
export function heatmapCells(hm: Heatmap): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  const h = hm.cell_deg / 2;
  return {
    type: "FeatureCollection",
    features: hm.cells.map(([lat, lon], i) => ({
      type: "Feature",
      id: i,
      properties: {},
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [lon - h, lat - h],
            [lon + h, lat - h],
            [lon + h, lat + h],
            [lon - h, lat + h],
            [lon - h, lat - h],
          ],
        ],
      },
    })),
  };
}

/** Level of every cell at `hour` for `layer`: -1 = unknown. Pure; allocation-free if `out` is reused. */
export function levelsAt(hm: Heatmap, layer: HeatmapLayer, hour: number, out?: Int8Array): Int8Array {
  const matrix = hm[layer];
  const result = out && out.length === matrix.length ? out : new Int8Array(matrix.length);
  for (let i = 0; i < matrix.length; i++) {
    const v = matrix[i][hour];
    result[i] = v === null || v === undefined ? -1 : v;
  }
  return result;
}

export function hourTimestamp(hm: Heatmap, hour: number): number {
  return new Date(hm.start_utc).getTime() + hour * 3_600_000;
}

/**
 * Cell lookup by position. Cell centres sit at multiples of `cell_deg` (backend corridor.py), so a
 * point belongs to the cell keyed by its rounded lat/lon multiples. Build once per plan.
 */
export function cellLocator(hm: Heatmap): (lon: number, lat: number) => number | null {
  const index = new Map<string, number>();
  const key = (lat: number, lon: number) => `${Math.round(lat / hm.cell_deg)},${Math.round(lon / hm.cell_deg)}`;
  hm.cells.forEach(([lat, lon], i) => index.set(key(lat, lon), i));
  return (lon, lat) => index.get(key(lat, lon)) ?? null;
}
