"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { lastTripHref } from "@/lib/lastTrip";
import styles from "./ui.module.css";

const noSubscription = () => () => {};

/** A big, obvious way back to the planner, to the exact trip the user was looking at. */
export function BackToTrip() {
  // sessionStorage only exists in the browser: the server render links to the empty planner.
  const href = useSyncExternalStore(noSubscription, lastTripHref, () => "/");
  return (
    <Link href={href} className={styles.backLink}>
      ← {href === "/" ? "Back to the planner" : "Back to your trip"}
    </Link>
  );
}
