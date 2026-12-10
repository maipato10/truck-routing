"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { HeatmapControls } from "@/components/planner/HeatmapControls";
import { useTripParams } from "@/hooks/useTripParams";
import { useTripPlan } from "@/hooks/useTripPlan";
import { rememberTrip } from "@/lib/lastTrip";
import { paramsFromRequest, requestKey } from "@/lib/tripParams";
import { UiStoreContext, createUiStore } from "@/state/uiStore";
import { CheckpointTable } from "./CheckpointTable";
import { RecommendationBanner } from "./RecommendationBanner";
import { EmptyState, ErrorState, LoadingState } from "./ResultStates";
import { RouteComparison } from "./RouteComparison";
import { TripForm } from "./TripForm";
import { TripMeta } from "./TripMeta";
import { Alert } from "@/components/ui/Alert";
import styles from "./planner.module.css";

// MapLibre (~1 MB) touches `window` on import: client-only, split out of the initial bundle, and
// only loaded once there is a trip to show. Focusing the form preloads it, so it is ready by the
// time the first plan arrives (docs/PERFORMANCE.md: home-page TBT).
const loadMap = () => import("@/components/map/TripMap");
const TripMap = dynamic(loadMap, {
  ssr: false,
  loading: () => <div className={styles.mapPlaceholder}>Loading map…</div>,
});

/**
 * Feature composition. State ownership (docs/ARCHITECTURE.md#state):
 * URL = the trip request · react-query = the plan · UI store = selection, slider, layer · form = drafts.
 */
export function PlannerPage() {
  const { request, submit, clear } = useTripParams();
  const query = useTripPlan(request);
  const [store] = useState(createUiStore);
  const plan = query.data ?? null;

  // New search → reset transient state (selected route, slider hour, focus) before anything reads it.
  useEffect(() => {
    store.resetForSearch(plan ? (plan.recommendation.route_id ?? plan.routes[0]?.id ?? null) : null);
  }, [plan, store]);

  // Remember this trip for "Back to your trip" on other pages.
  useEffect(() => rememberTrip(request ? paramsFromRequest(request).toString() : ""), [request]);

  const formKey = request ? requestKey(request) : "empty";
  return (
    <UiStoreContext.Provider value={store}>
      <div className={styles.layout}>
        <aside className={styles.panel} aria-label="Trip planner">
          <div className={styles.formBlock} onFocusCapture={() => void loadMap()}>
            <TripForm key={formKey} initial={request} onSubmit={submit} onClear={clear} busy={query.isFetching} />
          </div>
          <div className={styles.decision}>
            {!request && <EmptyState />}
            {request && query.isPending && <LoadingState />}
            {query.isError && <ErrorState error={query.error} onRetry={() => void query.refetch()} />}
            {plan && <RecommendationBanner plan={plan} />}
          </div>
          <div className={styles.results}>
            {plan && (
              <>
                {plan.meta.warnings.length > 0 && (
                  <Alert tone="unknown" icon="i" title="About these routes">
                    <ul className={styles.warnings}>
                      {plan.meta.warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </Alert>
                )}
                <RouteComparison plan={plan} />
                <CheckpointTable plan={plan} />
                <TripMeta plan={plan} />
              </>
            )}
          </div>
        </aside>
        <section className={styles.mapArea} aria-label="Map">
          {request ? (
            <TripMap plan={plan} />
          ) : (
            <div className={styles.mapPlaceholder}>
              <p>Your routes and the weather along them will appear here.</p>
            </div>
          )}
          {plan && (
            <div className={styles.mapOverlay}>
              <HeatmapControls plan={plan} />
            </div>
          )}
        </section>
      </div>
    </UiStoreContext.Provider>
  );
}
