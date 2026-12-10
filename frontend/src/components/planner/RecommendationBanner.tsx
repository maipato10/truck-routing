import type { TripPlan } from "@/api/types";
import { Alert } from "@/components/ui/Alert";
import { explainRecommendation } from "@/lib/explain";
import { STATUS } from "@/lib/risk";

/** The decision first: which route, why, and what to do if nothing is safe. */
export function RecommendationBanner({ plan }: { plan: TripPlan }) {
  const ex = explainRecommendation(plan);
  const status = STATUS[ex.tone];
  return (
    <section aria-labelledby="rec-heading">
      <h2 id="rec-heading" className="sr-only">
        Recommendation
      </h2>
      <Alert tone={status.tone} icon={status.icon} title={<span className="text-[17px]">{ex.headline}</span>} live>
        {ex.because && <p className="mt-1">{ex.because}</p>}
        {ex.advice && <p className="mt-1 font-semibold">{ex.advice}</p>}
      </Alert>
    </section>
  );
}
