import type { TripPlan } from "@/api/types";
import * as ui from "./styles";

/** Plain name of the road planner(s) used, from the API's provider id ("valhalla", "osrm", "valhalla+osrm"). */
function routingName(provider: string): string {
  const truck = provider.includes("valhalla");
  const general = provider.includes("osrm");
  if (provider.includes("fixture")) return "built-in demo roads (offline demo mode)";
  if (truck && general) return "the Valhalla truck planner, with the OSRM general road planner as backup";
  if (truck) return "the Valhalla truck planner (checks truck restrictions)";
  if (general) return "the OSRM general road planner (does not check truck restrictions)";
  return provider;
}

function weatherName(provider: string): string {
  if (provider.includes("fixture")) return "built-in demo weather (offline demo mode)";
  if (provider === "open-meteo") return "Open-Meteo hourly forecasts";
  return provider;
}

const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

/**
 * Where the data came from and what this search cost, in plain words. The exact numbers are kept
 * so a reviewer can check the API budget (docs/PERFORMANCE.md), but each one says what it means.
 */
export function TripMeta({ plan }: { plan: TripPlan }) {
  const m = plan.meta;
  const c = m.external_calls;
  const seconds = ((m.timings_ms.total ?? 0) / 1000).toFixed(1);
  const merged = c.weather_points_before_dedup - c.weather_points_after_dedup;
  return (
    <details className={ui.details}>
      <summary>Where this data comes from</summary>
      <ul className={`${ui.warnings} mt-2 space-y-1`}>
        <li>Roads: {routingName(m.routing_provider)}.</li>
        <li>
          Weather: {weatherName(m.weather_provider)}
          {m.weather_downloaded_by === "browser" &&
            ", downloaded by your browser and then scored by the server (the free forecast service limits shared servers, not people)"}
          .
        </li>
        <li>
          Weather was checked at {plural(c.weather_points_after_dedup, "place")} along the three routes
          {merged > 0 && <> (where routes share a road, the same place is only checked once)</>}.{" "}
          {c.weather_cache_hits > 0 &&
            `${plural(c.weather_cache_hits, "forecast")} came from a recent search, so they did not have to be downloaded again.`}
        </li>
        <li>
          This search made {c.total === 0 ? "no requests" : plural(c.total, "request")} to outside services
          {c.failed > 0 && <>, and {c.failed} of them failed</>}
          {c.total === 0 && ": everything was already saved from a recent search"}. It took {seconds} seconds.
        </li>
        <li>Each time is shown in that place&apos;s own time zone. The departure is in {plan.origin_timezone} time.</li>
      </ul>
    </details>
  );
}
