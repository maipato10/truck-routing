import type { TripPlan } from "@/api/types";
import styles from "./planner.module.css";

/** Data provenance and the per-search API budget: what the search cost and how fresh it is. */
export function TripMeta({ plan }: { plan: TripPlan }) {
  const m = plan.meta;
  const c = m.external_calls;
  return (
    <details className={styles.details}>
      <summary>Data sources &amp; performance</summary>
      <ul className={styles.metaList}>
        <li>
          Routing: {m.routing_provider} · Weather: {m.weather_provider} (hourly, forecast lattice{" "}
          {m.weather_lattice_deg}°)
        </li>
        <li>
          External calls: {c.total} (
          {Object.entries(c.by_provider)
            .map(([k, v]) => `${k} ${v}`)
            .join(", ") || "all cached"}
          ){c.failed > 0 && `, ${c.failed} failed`}
        </li>
        <li>
          Forecast points: {c.weather_points_before_dedup} sampled → {c.weather_points_after_dedup} unique →{" "}
          {c.weather_cache_hits} from cache
        </li>
        <li>
          Server time: {Math.round(m.timings_ms.total ?? 0)} ms (routing {Math.round(m.timings_ms.routing ?? 0)},
          weather {Math.round(m.timings_ms.weather ?? 0)}, risk {Math.round(m.timings_ms.compute ?? 0)})
        </li>
        <li>Times are shown in each place&apos;s local zone; departure is in {plan.origin_timezone}.</li>
      </ul>
    </details>
  );
}
