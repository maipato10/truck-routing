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
import * as ui from "./styles";

// MapLibre (~1 MB) touches `window` on import: client-only, split out of the initial bundle, and
// only loaded once there is a trip to show. Focusing the form preloads it, so it is ready by the
// time the first plan arrives (docs/PERFORMANCE.md: home-page TBT).
const MAP_PLACEHOLDER = "map-grid grid h-full min-h-90 place-items-center p-6 text-center text-muted";

const loadMap = () => import("@/components/map/TripMap");
const TripMap = dynamic(loadMap, {
  ssr: false,
  loading: () => <div className={MAP_PLACEHOLDER}>Loading map…</div>,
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

  // Wake the API as soon as the page opens. On a free host it sleeps when idle and takes up to a
  // minute to start; this way it is usually awake by the time the user has typed a place.
  useEffect(() => {
    fetch("/api/health").catch(() => {});
  }, []);

  // Remember this trip for "Back to your trip" on other pages.
  useEffect(() => rememberTrip(request ? paramsFromRequest(request).toString() : ""), [request]);

  const formKey = request ? requestKey(request) : "empty";
  return (
    <UiStoreContext.Provider value={store}>
      <div className="flex flex-col desk:grid desk:h-[calc(100dvh-52px)] desk:grid-cols-[minmax(360px,440px)_1fr] desk:grid-rows-[minmax(0,1fr)]">
        {/* Desktop: this panel scrolls on its own beside a full-height map. "relative" anchors the
            visually hidden radios in route cards to the panel, so they can never stretch the page.
            Phone: "contents" lets its children interleave with the map (form, decision, map, details). */}
        <aside
          className="contents desk:relative desk:flex desk:min-h-0 desk:flex-col desk:overflow-y-auto desk:border-r desk:border-line desk:bg-surface-0"
          aria-label="Trip planner"
        >
          <div
            className="order-1 border-b border-line bg-surface-1 px-4 py-3.5 desk:order-none"
            onFocusCapture={() => void loadMap()}
          >
            <TripForm key={formKey} initial={request} onSubmit={submit} onClear={clear} busy={query.isFetching} />
          </div>
          <div className="order-2 px-4 pt-3.5 empty:hidden desk:order-none">
            {!request && <EmptyState />}
            {request && query.isPending && <LoadingState />}
            {query.isError && <ErrorState error={query.error} onRetry={() => void query.refetch()} />}
            {plan && <RecommendationBanner plan={plan} />}
          </div>
          <div className="order-4 flex flex-col gap-3.5 px-4 pt-3.5 pb-8 desk:order-none">
            {plan && (
              <>
                {plan.meta.warnings.length > 0 && (
                  <Alert tone="unknown" icon="i" title="About these routes">
                    <ul className={ui.warnings}>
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
        <section
          className="relative order-3 mt-3.5 min-h-90 desk:order-none desk:mt-0 [&>:first-child]:h-[55dvh] desk:[&>:first-child]:h-full"
          aria-label="Map"
        >
          {request ? (
            <TripMap plan={plan} />
          ) : (
            <div className={MAP_PLACEHOLDER}>
              <p>Your routes and the weather along them will appear here.</p>
            </div>
          )}
          {plan && (
            <div className="px-2 pt-2 desk:absolute desk:bottom-7 desk:left-3 desk:z-2 desk:w-[min(400px,calc(100%-24px))] desk:p-0">
              <HeatmapControls plan={plan} />
            </div>
          )}
        </section>
      </div>
    </UiStoreContext.Provider>
  );
}
