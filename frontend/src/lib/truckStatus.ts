import type { Checkpoint, Condition, RiskLevel, Route } from "@/api/types";
import { RISK } from "./risk";

/**
 * "Where is truck X at this time, and what is the weather there?" in plain words, for the
 * forecast slider. The weather comes from the checkpoint the truck is passing at that time, so it
 * is the same ETA-matched risk the route cards and checkpoint table show.
 */
export type TruckStatus =
  { kind: "start" } | { kind: "arrived" } | { kind: "driving"; mile: number; checkpoint: Checkpoint };

/** `etaMs[i]` = checkpoint i's ETA in ms. O(log n). */
export function truckStatus(route: Route, etaMs: readonly number[], t: number): TruckStatus {
  const cps = route.checkpoints;
  const n = cps.length;
  if (n === 0 || t <= etaMs[0]) return { kind: "start" };
  if (t >= etaMs[n - 1]) return { kind: "arrived" };
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (etaMs[mid] <= t) lo = mid;
    else hi = mid;
  }
  const span = etaMs[hi] - etaMs[lo];
  const f = span > 0 ? (t - etaMs[lo]) / span : 0;
  const mile = cps[lo].distance_mi + (cps[hi].distance_mi - cps[lo].distance_mi) * f;
  return { kind: "driving", mile, checkpoint: f < 0.5 ? cps[lo] : cps[hi] };
}

const CONDITION_WORD: Record<Condition, string> = { wind: "wind", rain: "rain", snow: "snow" };

/** e.g. "Clear", "Moderate wind", "Severe wind (heavy load)", "Do not travel: snow", "No forecast". */
export function weatherPhrase(c: Checkpoint): string {
  if (c.level === "unknown") return "No forecast";
  if (c.level === "low") return "Clear";
  const causes = (Object.keys(c.by_condition) as Condition[])
    .filter((k) => c.by_condition[k] === c.level)
    .map((k) => CONDITION_WORD[k]);
  const what = causes.length ? causes.join(" and ") : "wind";
  const load = c.load_rule_applied ? " (heavy load)" : "";
  if (c.level === "no_travel") return `Do not travel: ${what}${load}`;
  return `${RISK[c.level].label} ${what}${load}`;
}

/**
 * The map's squares forecast a whole area (up to ~70 mi across); the truck's own status comes from
 * the exact road point. When the square around the truck is worse, say so, so the panel never
 * reads "Clear" while the truck sits on a coloured square. e.g. "moderate weather nearby".
 */
export function nearbyNote(onRoad: RiskLevel, area: RiskLevel): string | null {
  if (area === "unknown" || RISK[area].rank <= RISK[onRoad].rank) return null;
  return `${RISK[area].label.toLowerCase()} weather nearby`;
}
