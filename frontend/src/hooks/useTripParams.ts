"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import type { TripRequest } from "@/api/types";
import { paramsFromRequest, requestFromParams } from "@/lib/tripParams";

/** The trip request as URL state. `submit` pushes a history entry so Back returns to the last trip. */
export function useTripParams() {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const spString = sp.toString();
  const request = useMemo(() => requestFromParams(new URLSearchParams(spString)), [spString]);
  const submit = useCallback(
    (req: TripRequest) => router.push(`${pathname}?${paramsFromRequest(req).toString()}`, { scroll: false }),
    [router, pathname],
  );
  /** Back to an empty planner (also a history entry, so Back restores the trip). */
  const clear = useCallback(() => router.push(pathname, { scroll: false }), [router, pathname]);
  return { request, submit, clear };
}
