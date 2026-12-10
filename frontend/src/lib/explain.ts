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

/** "175 mi Moderate, 20 mi High", worst first; null when the whole route is Low. */
export function badWeather(route: Route): string | null {
  const m = route.miles;
  const parts = (
    [
      [m.no_travel, "No Travel"],
      [m.severe, "Severe"],
      [m.high, "High"],
      [m.moderate, "Moderate"],
      [m.unknown, "with no forecast"],
    ] as const
  )
    .filter(([mi]) => mi >= 0.5)
    .map(([mi, label]) => `${formatMiles(mi)} ${label}`);
  return parts.length ? parts.join(", ") : null;
}

/**
 * Why a route was not chosen, in plain words. With the routes, an average-risk elimination names
 * the actual weather ("175 mi Moderate") instead of only the 0–4 score, and admits when the losing
 * route was faster (safety is ranked before time).
 */
export function eliminationReason(e: Elimination, route?: Route, winner?: Route): string {
  if (e.criterion === "tie") return "Identical risk and time to the recommended route; listed order kept.";
  if (e.criterion === "travel_time") {
    const other = winner ? `Route ${winner.id}` : "the recommended route";
    return (
      `The weather is about as safe as on ${other}, but this route takes longer: ` +
      `${value(e.criterion, e.value)}, against ${value(e.criterion, e.best_value)} on ${other}.`
    );
  }
  if (e.criterion === "average_risk" && route && winner) {
    const faster =
      route.duration_s < winner.duration_s
        ? ` It is ${formatDuration(winner.duration_s - route.duration_s)} faster, but less bad weather comes before time.`
        : "";
    return (
      `More bad weather: ${badWeather(route) ?? "none"}, against ${badWeather(winner) ?? "none"} on Route ${winner.id} ` +
      `(risk score ${value(e.criterion, e.value)} vs ${value(e.criterion, e.best_value)}).${faster}`
    );
  }
  return `More ${CRITERION_NOUN[e.criterion]}: ${value(e.criterion, e.value)} vs ${value(e.criterion, e.best_value)}.`;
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
    const ruledOut = rec.eliminations.filter((e) => e.criterion !== "travel_time" && e.criterion !== "tie");
    if (ruledOut.length === 0) {
      return `The weather is about the same on all routes, and it is the fastest (${formatDuration(winner.duration_s)} vs ${others}).`;
    }
    // Some routes were dropped for weather first: say so, instead of claiming all routes are equal.
    const tied = [winner.id, ...losers.map((e) => e.route_id)].join(" and ");
    const dropped = ruledOut
      .map((e) => {
        const r = plan.routes.find((x) => x.id === e.route_id);
        return `Route ${e.route_id} has more bad weather${r && badWeather(r) ? ` (${badWeather(r)})` : ""}`;
      })
      .join("; ");
    return `${dropped}. Routes ${tied} have about the same weather, and ${winner.id} is the fastest of them (${formatDuration(winner.duration_s)} vs ${others}).`;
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
