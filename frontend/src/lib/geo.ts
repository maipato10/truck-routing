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

/**
 * Where to pin each route's name on the map: the point on that route farthest from every other
 * route, so the three labels sit where the roads visibly differ instead of on top of each other.
 * The first and last 10% are skipped (all routes share the start and end). Equirectangular
 * distance is plenty for ranking points. O(R² · S²) with S ≤ 120 samples per route.
 */
export function labelAnchors(routes: readonly (readonly LngLat[])[]): LngLat[] {
  const samples = routes.map((coords) => sample(coords, 120));
  return samples.map((own, i) => {
    const others = samples.filter((_, j) => j !== i).flat();
    const middle = own[Math.floor(own.length / 2)] ?? [0, 0];
    if (others.length === 0) return middle;
    const from = Math.floor(own.length * 0.1);
    const to = Math.max(from + 1, Math.ceil(own.length * 0.9));
    let best = middle;
    let bestD = -1;
    for (let k = from; k < to; k++) {
      const p = own[k];
      let nearest = Infinity;
      for (const q of others) nearest = Math.min(nearest, flatDist2(p, q));
      if (nearest > bestD) {
        bestD = nearest;
        best = p;
      }
    }
    return best;
  });
}

function sample(coords: readonly LngLat[], n: number): LngLat[] {
  if (coords.length <= n) return [...coords];
  const step = (coords.length - 1) / (n - 1);
  return Array.from({ length: n }, (_, k) => coords[Math.round(k * step)]);
}

function flatDist2(a: LngLat, b: LngLat): number {
  const kx = Math.cos(((a[1] + b[1]) / 2) * (Math.PI / 180));
  const dx = (a[0] - b[0]) * kx;
  const dy = a[1] - b[1];
  return dx * dx + dy * dy;
}
