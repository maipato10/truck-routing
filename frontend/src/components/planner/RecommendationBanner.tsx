import type { TripPlan } from "@/api/types";
import { Alert } from "@/components/ui/Alert";
import { explainRecommendation } from "@/lib/explain";
import { STATUS } from "@/lib/risk";
import styles from "./planner.module.css";

/** The decision first: which route, why, and what to do if nothing is safe. */
export function RecommendationBanner({ plan }: { plan: TripPlan }) {
  const ex = explainRecommendation(plan);
  const status = STATUS[ex.tone];
  return (
    <section aria-labelledby="rec-heading">
      <h2 id="rec-heading" className="visually-hidden">
        Recommendation
      </h2>
      <Alert
        tone={status.tone}
        icon={status.icon}
        title={<span className={styles.recHeadline}>{ex.headline}</span>}
        live
      >
        {ex.because && <p className={styles.recBecause}>{ex.because}</p>}
        {ex.advice && <p className={styles.recAdvice}>{ex.advice}</p>}
      </Alert>
    </section>
  );
}
