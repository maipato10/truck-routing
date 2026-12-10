import type { CriterionKey, Elimination, Route, TripPlan } from "@/api/types";
import { formatDuration, formatMiles, formatTime } from "./format";

/** Sentences that explain the recommendation, built from the structured API ranking. */

const CRITERION_NOUN: Record<Exclude<CriterionKey, "tie">, string> = {
  no_travel_miles: "No Travel miles",
  severe_miles: "Severe miles",
  high_miles: "High miles (Unknown counted as High)",
  average_risk: "average risk",
  travel_time: "travel time",
};

function value(criterion: CriterionKey, v: number): string {
  if (criterion === "travel_time") return formatDuration(v);
  if (criterion === "average_risk") return v.toFixed(2);
  return formatMiles(v);
}

export function eliminationReason(e: Elimination): string {
  if (e.criterion === "tie") return "Identical risk and time to the recommended route; listed order kept.";
  const noun = CRITERION_NOUN[e.criterion];
  if (e.criterion === "travel_time") {
    return `Same risk tier, but slower: ${value(e.criterion, e.value)} vs ${value(e.criterion, e.best_value)}.`;
  }
  return `More ${noun}: ${value(e.criterion, e.value)} vs ${value(e.criterion, e.best_value)}.`;
}

export interface Explanation {
  tone: "clear" | "caution" | "unsafe" | "unavailable";
  headline: string;
  because: string | null;
  advice: string | null;
}

export function explainRecommendation(plan: TripPlan): Explanation {
  const rec = plan.recommendation;
  const byId = new Map(plan.routes.map((r) => [r.id, r]));
  if (rec.status === "unavailable" || !rec.route_id) {
    return {
      tone: "unavailable",
      headline: "No recommendation: weather data could not be retrieved",
      because: "Risk is Unknown on every route. Unknown is never treated as safe.",
      advice: "Retry in a few minutes, or check conditions with your dispatcher before departing.",
    };
  }
  const winner = byId.get(rec.route_id) as Route;
  const name = `Route ${winner.id}`;
  const because = winnerReason(plan, winner);

  if (rec.all_unsafe) {
    const s = rec.departure_suggestion;
    const advice = s
      ? `Leaving ${s.delay_hours} h later (${formatTime(s.departure_local, plan.origin_timezone)}) makes Route ${s.route_id} ${s.status === "clear" ? "clear" : "free of Severe and No Travel"}.`
      : `No departure in the next ${rec.searched_delay_hours} h clears every Severe / No Travel stretch. Consider postponing.`;
    return {
      tone: "unsafe",
      headline: `No safe route at this departure. Least risky: ${name} (${winner.label})`,
      because,
      advice,
    };
  }
  return {
    tone: rec.status === "caution" ? "caution" : "clear",
    headline: `Take ${name}: ${winner.label}`,
    because,
    advice:
      rec.status === "caution"
        ? "Expect High-risk or unforecast stretches: check the flagged checkpoints before you go."
        : null,
  };
}

function winnerReason(plan: TripPlan, winner: Route): string {
  const rec = plan.recommendation;
  const decided = rec.decided_by;
  if (plan.routes.length === 1) return "It is the only route available.";
  if (!decided || decided === "tie") return "All routes are identical on risk and time; the first was kept.";
  const losers = rec.eliminations.filter((e) => e.criterion === decided);
  const others = losers.map((e) => `${value(decided, e.value)} on ${e.route_id}`).join(", ");
  if (decided === "travel_time") {
    return `Risk is equivalent on all routes, and it is the fastest (${formatDuration(winner.duration_s)} vs ${others}).`;
  }
  const winnerValue =
    decided === "average_risk"
      ? winner.ranking_average_risk
      : decided === "no_travel_miles"
        ? winner.miles.no_travel
        : decided === "severe_miles"
          ? winner.miles.severe
          : winner.miles.high + winner.miles.unknown;
  return `It has the fewest ${CRITERION_NOUN[decided]}: ${value(decided, winnerValue)} vs ${others}.`;
}
