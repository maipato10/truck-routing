import { expect, it } from "vitest";
import { checkpoint, route } from "@/test/fixtures";
import { nearbyNote, truckStatus, weatherPhrase } from "./truckStatus";

const r = route("A", {
  checkpoints: [
    checkpoint({ index: 0, distance_mi: 0 }),
    checkpoint({
      index: 1,
      distance_mi: 25,
      level: "moderate",
      by_condition: { wind: "moderate", rain: "low", snow: "low" },
    }),
    checkpoint({ index: 2, distance_mi: 50 }),
  ],
});
const etas = [0, 1000, 2000];

it("places the truck by time and reports the checkpoint it is passing", () => {
  expect(truckStatus(r, etas, 0)).toEqual({ kind: "start" });
  expect(truckStatus(r, etas, 2000)).toEqual({ kind: "arrived" });
  const s = truckStatus(r, etas, 900);
  expect(s.kind).toBe("driving");
  if (s.kind !== "driving") return;
  expect(s.mile).toBeCloseTo(22.5);
  expect(s.checkpoint.index).toBe(1); // nearer in time to checkpoint 1 than 0
});

it("says the weather in plain words, naming the cause and the load", () => {
  expect(weatherPhrase(checkpoint())).toBe("Clear");
  expect(weatherPhrase(checkpoint({ level: "unknown" }))).toBe("No forecast");
  expect(
    weatherPhrase(
      checkpoint({
        level: "severe",
        by_condition: { wind: "high", rain: "low", snow: "low" },
        load_rule_applied: true,
      }),
    ),
  ).toBe("Severe wind (heavy load)"); // the load raised High wind to Severe
  expect(
    weatherPhrase(checkpoint({ level: "no_travel", by_condition: { wind: "low", rain: "low", snow: "no_travel" } })),
  ).toBe("Do not travel: snow");
  expect(weatherPhrase(checkpoint({ level: "high", by_condition: { wind: "high", rain: "high", snow: "low" } }))).toBe(
    "High wind and rain",
  );
});

it("mentions worse weather in the surrounding square, and only when it is worse", () => {
  expect(nearbyNote("low", "moderate")).toBe("moderate weather nearby");
  expect(nearbyNote("high", "moderate")).toBeNull();
  expect(nearbyNote("low", "low")).toBeNull();
  expect(nearbyNote("low", "unknown")).toBeNull();
});
