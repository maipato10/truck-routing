"use client";

import type { Checkpoint, TripPlan } from "@/api/types";
import { RiskBadge } from "@/components/ui/RiskBadge";
import { formatRate, formatTime } from "@/lib/format";
import { useUi, useUiStoreApi } from "@/state/uiStore";
import * as ui from "./styles";

/** "Wind 9 mph, gusts 19 · Rain 0.12 in/h": rain and snow only when there is some. */
function weatherLine(c: Checkpoint): string {
  const w = c.conditions;
  if (!w) return "No forecast for this time";
  const parts = [`Wind ${w.wind_mph?.toFixed(0) ?? "n/a"} mph, gusts ${w.gust_mph?.toFixed(0) ?? "n/a"}`];
  if (w.rain_in_hr) parts.push(`Rain ${formatRate(w.rain_in_hr, "in/h")}`);
  if (w.snow_in_hr) parts.push(`Snow ${formatRate(w.snow_in_hr, "in/h")}`);
  return parts.join(" · ");
}

/**
 * The selected route's checkpoints as a list that fits the side panel (no sideways scrolling):
 * the accessible equivalent of the map markers, and a keyboard path to them ("Show on map").
 */
export function CheckpointTable({ plan }: { plan: TripPlan }) {
  const selectedId = useUi((s) => s.selectedRouteId);
  const store = useUiStoreApi();
  const route = plan.routes.find((r) => r.id === selectedId) ?? plan.routes[0];
  if (!route) return null;
  return (
    <details className={ui.details}>
      <summary>
        Route {route.id} weather, checked every {plan.interval_mi} mi ({route.checkpoints.length} places)
      </summary>
      <p className="mt-1.5 mb-0 text-[13px] text-muted">
        The forecast for when the truck reaches each place. A longer route has more places. Times are local.
      </p>
      <ol className="m-0 mt-2 list-none p-0">
        {route.checkpoints.map((c) => (
          <li key={c.index} className="border-t border-surface-2 py-1.5 first:border-t-0">
            <div className="flex items-center gap-2">
              <RiskBadge level={c.level} />
              <span className="min-w-0 flex-1 text-sm tabular-nums">
                <strong>Mile {c.distance_mi.toFixed(0)}</strong>
                <span className="text-muted"> · {formatTime(c.eta_local, c.timezone)}</span>
              </span>
              <button
                type="button"
                className="flex-none cursor-pointer border-0 bg-transparent p-0 text-[13px] text-accent underline"
                onClick={() => store.set({ focusedCheckpoint: { routeId: route.id, index: c.index } })}
              >
                Show<span className="sr-only"> mile {c.distance_mi.toFixed(0)}</span> on map
              </button>
            </div>
            <div className="mt-0.5 text-[13px] text-muted">
              {weatherLine(c)}
              {c.reasons.length > 0 && <span className="font-semibold text-ink"> · {c.reasons.join("; ")}</span>}
            </div>
          </li>
        ))}
      </ol>
    </details>
  );
}
