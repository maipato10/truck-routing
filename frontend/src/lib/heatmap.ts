import type { Heatmap } from "@/api/types";

export const HEATMAP_LAYERS = ["combined", "wind", "rain", "snow"] as const;
export type HeatmapLayer = (typeof HEATMAP_LAYERS)[number];

export const HEATMAP_LAYER_LABELS: Record<HeatmapLayer, string> = {
  combined: "Combined risk (incl. load rules)",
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

/** Count of cells per level at an hour, for the legend ("12 cells Severe"). */
export function levelCounts(levels: Int8Array): number[] {
  const counts = [0, 0, 0, 0, 0, 0]; // 0..4 + unknown at index 5
  for (const v of levels) counts[v < 0 ? 5 : v] += 1;
  return counts;
}

export function hourTimestamp(hm: Heatmap, hour: number): number {
  return new Date(hm.start_utc).getTime() + hour * 3_600_000;
}
