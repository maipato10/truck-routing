"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { lastTripHref } from "@/lib/lastTrip";

const noSubscription = () => () => {};

/** A big, obvious way back to the planner, to the exact trip the user was looking at. */
export function BackToTrip() {
  // sessionStorage only exists in the browser: the server render links to the empty planner.
  const href = useSyncExternalStore(noSubscription, lastTripHref, () => "/");
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-accent px-4 py-2 font-bold text-accent-ink no-underline hover:brightness-110"
    >
      ← {href === "/" ? "Back to the planner" : "Back to your trip"}
    </Link>
  );
}
