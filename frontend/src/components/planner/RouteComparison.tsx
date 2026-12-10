"use client";

import type { Route, TripPlan } from "@/api/types";
import { RiskBar } from "@/components/ui/RiskBar";
import { eliminationReason } from "@/lib/explain";
import { formatAverageRisk, formatDuration, formatMiles, formatTime } from "@/lib/format";
import { RISK, STATUS } from "@/lib/risk";
import { useUi, useUiStoreApi } from "@/state/uiStore";
import styles from "./planner.module.css";

/** One card per route, best first. Selecting a card highlights the route and its checkpoints. */
export function RouteComparison({ plan }: { plan: TripPlan }) {
  const selected = useUi((s) => s.selectedRouteId);
  const store = useUiStoreApi();
  const ordered = [...plan.routes].sort((a, b) => a.rank - b.rank);
  const reasons = new Map(plan.recommendation.eliminations.map((e) => [e.route_id, eliminationReason(e)]));
  return (
    <section aria-labelledby="routes-heading">
      <h2 id="routes-heading" className={styles.sectionTitle}>
        Route comparison
      </h2>
      <div role="radiogroup" aria-label="Select a route to inspect" className={styles.routeList}>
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
      className={`${styles.routeCard} ${selected ? styles.routeCardSelected : ""}`}
      onClick={onSelect}
      data-testid={`route-card-${route.id}`}
    >
      <label className={styles.routeHead}>
        <input type="radio" name="route" className="visually-hidden" checked={selected} onChange={onSelect} />
        <span className={styles.routeId} aria-hidden="true">
          {route.id}
        </span>
        <span className={styles.routeName}>
          <strong>Route {route.id}</strong> <span className={styles.subtle}>{route.label}</span>
        </span>
        {recommended && <span className={styles.recommendedTag}>Recommended</span>}
      </label>
      <dl className={styles.stats}>
        <div>
          <dt>Distance</dt>
          <dd>{formatMiles(route.distance_mi)}</dd>
        </div>
        <div>
          <dt>Time</dt>
          <dd>
            {formatDuration(route.duration_s)}
            {route.rest_stops > 0 && <span className={styles.subtle}> · {route.rest_stops} rest</span>}
          </dd>
        </div>
        <div>
          <dt>Arrive</dt>
          <dd>{formatTime(route.arrival_local, route.checkpoints.at(-1)?.timezone ?? plan.origin_timezone)}</dd>
        </div>
        <div>
          <dt>Avg risk</dt>
          <dd>{formatAverageRisk(route.average_risk)} / 4</dd>
        </div>
      </dl>
      <RiskBar miles={m} />
      <p className={styles.milesLine}>
        <span style={{ color: RISK[status.tone].color }} aria-hidden="true">
          {status.icon}
        </span>{" "}
        <strong>{status.label}</strong>
        {" · "}
        {m.no_travel > 0 && <>{formatMiles(m.no_travel)} No Travel · </>}
        {formatMiles(m.severe)} Severe · {formatMiles(m.high)} High
        {m.unknown > 0 && <> · {formatMiles(m.unknown)} Unknown</>}
      </p>
      {whyNot && <p className={styles.whyNot}>Not chosen: {whyNot}</p>}
      {route.warnings.length > 0 && (
        <ul className={styles.warnings}>
          {route.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
