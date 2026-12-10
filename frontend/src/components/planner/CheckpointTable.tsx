"use client";

import type { TripPlan } from "@/api/types";
import { RiskBadge } from "@/components/ui/RiskBadge";
import { formatRate, formatTime } from "@/lib/format";
import { useUi, useUiStoreApi } from "@/state/uiStore";
import * as ui from "./styles";

/**
 * Table view of the selected route's checkpoints: the accessible equivalent of the map markers,
 * and a keyboard path to them ("Show" focuses the checkpoint on the map).
 */
export function CheckpointTable({ plan }: { plan: TripPlan }) {
  const selectedId = useUi((s) => s.selectedRouteId);
  const store = useUiStoreApi();
  const route = plan.routes.find((r) => r.id === selectedId) ?? plan.routes[0];
  if (!route) return null;
  return (
    <details className={ui.details}>
      <summary>
        Checkpoints on Route {route.id} ({route.checkpoints.length}, every {plan.interval_mi} mi)
      </summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full border-collapse text-[13px] [&_:is(th,td)]:border-b [&_:is(th,td)]:border-surface-2 [&_:is(th,td)]:px-1.5 [&_:is(th,td)]:py-1 [&_:is(th,td)]:text-left [&_:is(th,td)]:align-top [&_:is(th,td)]:whitespace-nowrap">
          <thead>
            <tr>
              <th scope="col">Mile</th>
              <th scope="col">ETA (local)</th>
              <th scope="col">Risk</th>
              <th scope="col">Wind / gust</th>
              <th scope="col">Rain</th>
              <th scope="col">Snow</th>
              <th scope="col">Why</th>
              <th scope="col">
                <span className="sr-only">Map</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {route.checkpoints.map((c) => (
              <tr key={c.index}>
                <td>{c.distance_mi.toFixed(0)}</td>
                <td>{formatTime(c.eta_local, c.timezone)}</td>
                <td>
                  <RiskBadge level={c.level} />
                </td>
                <td>
                  {c.conditions
                    ? `${c.conditions.wind_mph?.toFixed(0) ?? "n/a"} / ${c.conditions.gust_mph?.toFixed(0) ?? "n/a"} mph`
                    : "n/a"}
                </td>
                <td>{formatRate(c.conditions?.rain_in_hr, "in/h")}</td>
                <td>{formatRate(c.conditions?.snow_in_hr, "in/h")}</td>
                <td className="min-w-45 whitespace-normal!">{c.reasons.join("; ") || "Calm"}</td>
                <td>
                  <button
                    type="button"
                    className="cursor-pointer border-0 bg-transparent p-0 text-accent underline"
                    onClick={() => store.set({ focusedCheckpoint: { routeId: route.id, index: c.index } })}
                  >
                    Show<span className="sr-only"> mile {c.distance_mi.toFixed(0)} on map</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
