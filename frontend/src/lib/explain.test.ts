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
    "Same risk tier, but slower: 2h 30m vs 2h 00m.",
  );
  expect(eliminationReason({ route_id: "B", criterion: "tie", value: 0, best_value: 0 })).toMatch(/Identical/);
});
