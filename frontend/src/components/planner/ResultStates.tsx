import { ApiRequestError } from "@/api/client";
import { Alert, Spinner } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import styles from "./planner.module.css";

export function EmptyState() {
  return (
    <div className={styles.empty}>
      <h2 className={styles.sectionTitle}>Plan a weather-safe trip</h2>
      <p>
        Enter origin, destination, departure time and load. You get three routes, the weather each one meets at the
        truck&apos;s ETA every 10, 25 or 50 miles, and a recommendation with the reason behind it.
      </p>
    </div>
  );
}

export function LoadingState() {
  return (
    <div className={styles.loading} role="status" aria-live="polite">
      <Spinner label="Planning routes" />
      <div>
        <strong>Planning routes and checking the forecast…</strong>
        <p className={styles.subtle}>Routing three options, then sampling the weather at each checkpoint ETA.</p>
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
      <p style={{ margin: "4px 0 8px" }}>{e?.message ?? "Unexpected error."}</p>
      {e?.status !== 422 && e?.code !== "no_route" && <Button onClick={onRetry}>Retry</Button>}
    </Alert>
  );
}
