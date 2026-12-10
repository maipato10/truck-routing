"use client";

import { useEffect, useState } from "react";
import { ApiRequestError } from "@/api/client";
import { Alert, Spinner } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import * as ui from "./styles";

export function EmptyState() {
  return (
    <div>
      <h2 className={ui.sectionTitle}>Plan a weather-safe trip</h2>
      <p className="text-muted">
        Enter where you start, where you&apos;re going, when you leave and how heavy the load is. You get three roads to
        choose from, the weather the truck will meet along each one, and the safest choice with the reason why.
      </p>
    </div>
  );
}

/** After this long, say why: on a free host the API may be waking up, which takes up to a minute. */
const SLOW_MS = 10_000;

export function LoadingState() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="flex items-start gap-3" role="status" aria-live="polite">
      <Spinner label="Planning routes" />
      <div>
        <strong>Planning routes and checking the forecast…</strong>
        <p className={`${ui.subtle} mt-0.5`}>
          {slow
            ? "This is taking longer than usual. The server may be starting up after a quiet period, which can take up to a minute. Please keep this page open."
            : "Finding three roads, then checking the weather where the truck will be along each one."}
        </p>
      </div>
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const e = error instanceof ApiRequestError ? error : null;
  const title =
    e?.code === "no_route"
      ? "No truck route between these places"
      : e?.status === 422
        ? "Please check the trip details"
        : e?.status === 429
          ? "Too many searches. Wait a minute."
          : "Couldn't plan this trip";
  return (
    <Alert tone="severe" icon="!" title={title} live>
      <p className="mt-1 mb-2">{e?.message ?? "Unexpected error."}</p>
      {e?.status !== 422 && e?.code !== "no_route" && <Button onClick={onRetry}>Retry</Button>}
    </Alert>
  );
}
