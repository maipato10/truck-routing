"use client";

import { useQuery } from "@tanstack/react-query";
import { ApiRequestError, planTrip } from "@/api/client";
import type { TripRequest } from "@/api/types";
import { requestKey } from "@/lib/tripParams";

/**
 * Server state for the current trip. The key is the canonical URL params, so:
 * - a new search is a new key: the old request loses its observer and react-query aborts it
 *   (the AbortSignal is consumed by fetch), and `data` is undefined, so no stale plan is shown;
 * - unmounting the page (navigating away) aborts too;
 * - coming back to the same URL within 5 min shows the cached plan instantly.
 */
export function useTripPlan(request: TripRequest | null) {
  return useQuery({
    queryKey: ["trip-plan", request ? requestKey(request) : null],
    queryFn: ({ signal }) => planTrip(request as TripRequest, signal),
    enabled: request !== null,
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    retry: (failures, err) => failures < 1 && err instanceof ApiRequestError && (err.status === 0 || err.status >= 500),
    refetchOnWindowFocus: false,
  });
}
