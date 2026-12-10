"use client";

import { useQuery } from "@tanstack/react-query";
import { geocode } from "@/api/client";
import { useDebouncedValue } from "./useDebouncedValue";

/** Debounced place search. Superseded keystrokes are aborted (react-query passes the signal). */
export function useGeocode(text: string) {
  const q = useDebouncedValue(text.trim(), 250);
  return useQuery({
    queryKey: ["geocode", q.toLowerCase()],
    queryFn: ({ signal }) => geocode(q, signal),
    enabled: q.length >= 2,
    staleTime: 24 * 3600_000,
    retry: false,
  });
}
