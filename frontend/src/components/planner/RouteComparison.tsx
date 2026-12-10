"use client";

import type { Route, TripPlan } from "@/api/types";
import { RiskBar } from "@/components/ui/RiskBar";
import { eliminationReason } from "@/lib/explain";
import { formatAverageRisk, formatDuration, formatMiles, formatTime } from "@/lib/format";
import { RISK, STATUS } from "@/lib/risk";
import { cn } from "@/lib/cn";
import { useUi, useUiStoreApi } from "@/state/uiStore";
import * as ui from "./styles";

/** One card per route, best first. Selecting a card highlights the route and its checkpoints. */
export function RouteComparison({ plan }: { plan: TripPlan }) {
  const selected = useUi((s) => s.selectedRouteId);
  const store = useUiStoreApi();
  const ordered = [...plan.routes].sort((a, b) => a.rank - b.rank);
  const byId = new Map(plan.routes.map((r) => [r.id, r]));
  const winner = plan.recommendation.route_id ? byId.get(plan.recommendation.route_id) : undefined;
  const reasons = new Map(
    plan.recommendation.eliminations.map((e) => [e.route_id, eliminationReason(e, byId.get(e.route_id), winner)]),
  );
  return (
    <section aria-labelledby="routes-heading">
      <h2 id="routes-heading" className={ui.sectionTitle}>
        Route comparison
      </h2>
      <p className="-mt-1 mb-2.5 text-[13px] text-muted">
        <strong className="text-ink">Risk score:</strong> the average weather risk per mile, from 0 (clear the whole
        way) to 4 (No Travel the whole way). Routes are ranked by Severe miles, then High miles, then this score, then
        time.
      </p>
      <div role="radiogroup" aria-label="Select a route to inspect" className="flex flex-col gap-2.5">
        {ordered.map((r) => (
          <RouteCard
            key={r.id}
            route={r}
            plan={plan}
            selected={r.id === selected}
            recommended={r.id === plan.recommendation.route_id}
            whyNot={reasons.get(r.id)}
            onSelect={() => store.set({ selectedRouteId: r.id, focusedCheckpoint: null })}
          />
        ))}
      </div>
    </section>
  );
}

function RouteCard({
  route,
  plan,
  selected,
  recommended,
  whyNot,
  onSelect,
}: {
  route: Route;
  plan: TripPlan;
  selected: boolean;
  recommended: boolean;
  whyNot?: string;
  onSelect: () => void;
}) {
  const status = STATUS[route.status];
  const m = route.miles;
  return (
    // The whole card is clickable; the native radio inside provides keyboard and screen-reader access.
    <div
      className={cn(
        "flex w-full cursor-pointer flex-col gap-2 rounded-card border border-line bg-surface-1 p-3 text-left has-[input:focus-visible]:outline-3 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-accent",
        selected && "border-2 border-navy shadow-card",
      )}
      onClick={onSelect}
      data-testid={`route-card-${route.id}`}
    >
      <label className="flex cursor-pointer items-center gap-2">
        <input type="radio" name="route" className="sr-only" checked={selected} onChange={onSelect} />
        <span
          className="inline-grid size-6.5 place-items-center rounded-md bg-navy font-extrabold text-white"
          aria-hidden="true"
        >
          {route.id}
        </span>
        <span className="min-w-0 flex-1">
          <strong>Route {route.id}</strong> <span className={ui.subtle}>{route.label}</span>
        </span>
        {recommended && (
          <span className="rounded-full bg-navy px-2 py-0.5 text-xs font-bold text-white">Recommended</span>
        )}
      </label>
      <dl className="m-0 grid grid-cols-4 gap-1 [&_dd]:text-sm [&_dd]:font-bold [&_dt]:text-[11px] [&_dt]:tracking-[0.03em] [&_dt]:text-muted [&_dt]:uppercase">
        <div>
          <dt>Distance</dt>
          <dd>{formatMiles(route.distance_mi)}</dd>
        </div>
        <div>
          <dt>Time</dt>
          <dd>{formatDuration(route.duration_s)}</dd>
        </div>
        <div>
          <dt>Arrive</dt>
          <dd>{formatTime(route.arrival_local, route.checkpoints.at(-1)?.timezone ?? plan.origin_timezone)}</dd>
        </div>
        <div>
          <dt>Risk score</dt>
          <dd>{formatAverageRisk(route.average_risk)} / 4</dd>
        </div>
      </dl>
      {route.rest_stops > 0 && (
        <p className="m-0 text-[13px] text-muted">
          Time includes {route.rest_stops} overnight {route.rest_stops === 1 ? "rest" : "rests"} of 10 h (the legal stop
          after 11 h of driving) and the 30-min breaks.
        </p>
      )}
      <RiskBar miles={m} />
      <p className="m-0 text-[13px]">
        <span style={{ color: RISK[status.tone].color }} aria-hidden="true">
          {status.icon}
        </span>{" "}
        <strong>{status.label}</strong>
        {" · "}
        {m.no_travel > 0 && <>{formatMiles(m.no_travel)} No Travel · </>}
        {formatMiles(m.severe)} Severe · {formatMiles(m.high)} High · {formatMiles(m.moderate)} Moderate
        {m.unknown > 0 && <> · {formatMiles(m.unknown)} Unknown</>}
      </p>
      {whyNot && <p className="m-0 text-[13px] text-muted">Not chosen: {whyNot}</p>}
      {route.warnings.length > 0 && (
        <ul className={ui.warnings}>
          {route.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
