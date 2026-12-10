import { describe, expect, it } from "vitest";
import { plan, route } from "@/test/fixtures";
import { eliminationReason, explainRecommendation } from "./explain";

describe("explainRecommendation", () => {
  it("names the route and says it is fastest when risk ties", () => {
    const ex = explainRecommendation(plan());
    expect(ex.tone).toBe("clear");
    expect(ex.headline).toBe("Take Route A: I-A");
    expect(ex.because).toMatch(/fastest/);
  });

  it("explains a severe-miles decision with the numbers", () => {
    const p = plan({
      routes: [
        route("A", { miles: { low: 90, moderate: 0, high: 0, severe: 10, no_travel: 0, unknown: 0 } }),
        route("B"),
      ],
    });
    p.recommendation = {
      ...p.recommendation,
      route_id: "B",
      decided_by: "severe_miles",
      eliminations: [{ route_id: "A", criterion: "severe_miles", value: 10, best_value: 0 }],
    };
    expect(explainRecommendation(p).because).toBe("It has the fewest Severe miles: 0.0 mi vs 10 mi on A.");
  });

  it("gives a later departure when every route is unsafe", () => {
    const p = plan();
    p.recommendation = {
      ...p.recommendation,
      status: "unsafe",
      all_unsafe: true,
      searched_delay_hours: 48,
      departure_suggestion: {
        delay_hours: 6,
        departure_utc: "2026-01-01T18:00:00Z",
        departure_local: "2026-01-01T12:00:00-06:00",
        route_id: "B",
        status: "clear",
        miles: { low: 100, moderate: 0, high: 0, severe: 0, no_travel: 0, unknown: 0 },
      },
    };
    const ex = explainRecommendation(p);
    expect(ex.tone).toBe("unsafe");
    expect(ex.headline).toMatch(/No safe route/);
    expect(ex.advice).toMatch(/Leaving 6 h later .* Route B clear/);
  });

  it("refuses to recommend without weather", () => {
    const p = plan();
    p.recommendation = { ...p.recommendation, route_id: null, decided_by: null, status: "unavailable" };
    const ex = explainRecommendation(p);
    expect(ex.tone).toBe("unavailable");
    expect(ex.because).toMatch(/never treated as safe/);
  });
});

it("phrases eliminations", () => {
  expect(eliminationReason({ route_id: "B", criterion: "travel_time", value: 9000, best_value: 7200 })).toBe(
    "The weather is about as safe as on the recommended route, but this route takes longer: 2h 30m, against 2h 00m on the recommended route.",
  );
  expect(eliminationReason({ route_id: "B", criterion: "tie", value: 0, best_value: 0 })).toMatch(/Identical/);
});

it("names the bad weather when a faster route loses on risk score", () => {
  const a = route("A", {
    duration_s: 36 * 3600,
    miles: { low: 1901, moderate: 175, high: 0, severe: 0, no_travel: 0, unknown: 0 },
  });
  const c = route("C", { duration_s: 40 * 3600 });
  expect(eliminationReason({ route_id: "A", criterion: "average_risk", value: 0.084, best_value: 0 }, a, c)).toBe(
    "More bad weather: 175 mi Moderate, against none on Route C (risk score 0.08 vs 0.00). " +
      "It is 4h 00m faster, but less bad weather comes before time.",
  );
});

it("does not claim all routes are equal when one was dropped for weather", () => {
  const p = plan({
    routes: [
      route("A", { miles: { low: 1901, moderate: 175, high: 0, severe: 0, no_travel: 0, unknown: 0 } }),
      route("B", { duration_s: 41 * 3600 }),
      route("C", { duration_s: 40 * 3600 }),
    ],
  });
  p.recommendation = {
    ...p.recommendation,
    route_id: "C",
    decided_by: "travel_time",
    eliminations: [
      { route_id: "A", criterion: "average_risk", value: 0.084, best_value: 0 },
      { route_id: "B", criterion: "travel_time", value: 41 * 3600, best_value: 40 * 3600 },
    ],
  };
  const because = explainRecommendation(p).because;
  expect(because).toBe(
    "Route A has more bad weather (175 mi Moderate). Routes C and B have about the same weather, and C is the fastest of them (1d 16h vs 1d 17h on B).",
  );
});
