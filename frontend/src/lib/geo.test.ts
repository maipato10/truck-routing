import { expect, it } from "vitest";
import { checkpoint } from "@/test/fixtures";
import { decodeRoute, positionAt } from "./geo";

it("decodes precision-5 polylines to [lon, lat]", () => {
  expect(decodeRoute("_p~iF~ps|U_ulLnnqC")).toEqual([
    [-120.2, 38.5],
    [-120.95, 40.7],
  ]);
});

it("interpolates the truck position by ETA and is null outside the trip", () => {
  const cps = [checkpoint({ lat: 40, lon: -100 }), checkpoint({ index: 1, lat: 40, lon: -98 })];
  const etas = [0, 1000];
  expect(positionAt(cps, etas, 500)).toEqual([-99, 40]);
  expect(positionAt(cps, etas, -1)).toBeNull();
  expect(positionAt(cps, etas, 1001)).toBeNull();
  expect(positionAt([], [], 0)).toBeNull();
});
