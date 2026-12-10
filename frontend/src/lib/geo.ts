import polyline from "@mapbox/polyline";
import type { Checkpoint } from "@/api/types";

export type LngLat = [number, number];

/** Encoded polyline (precision 5, as sent by the API) → GeoJSON-ordered [lon, lat] pairs. */
export function decodeRoute(encoded: string): LngLat[] {
  return polyline.decode(encoded, 5).map(([lat, lon]) => [lon, lat]);
}

/**
 * Where the truck is at time `t` (ms): linear interpolation between consecutive checkpoints by ETA.
 * Returns null before departure / after arrival. O(log n) via binary search.
 */
export function positionAt(checkpoints: readonly Checkpoint[], etaMs: readonly number[], t: number): LngLat | null {
  const n = checkpoints.length;
  if (n === 0 || t < etaMs[0] || t > etaMs[n - 1]) return null;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (etaMs[mid] <= t) lo = mid;
    else hi = mid;
  }
  const a = checkpoints[lo];
  const b = checkpoints[hi];
  const span = etaMs[hi] - etaMs[lo];
  const f = span > 0 ? (t - etaMs[lo]) / span : 0;
  return [a.lon + (b.lon - a.lon) * f, a.lat + (b.lat - a.lat) * f];
}
