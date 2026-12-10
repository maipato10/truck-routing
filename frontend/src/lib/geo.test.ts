import { expect, it } from "vitest";
import { checkpoint } from "@/test/fixtures";
import { decodeRoute, labelAnchors, positionAt, type LngLat } from "./geo";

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

it("pins each route label where that route is farthest from the others", () => {
  const line = (bulge: number): LngLat[] =>
    Array.from({ length: 21 }, (_, k) => [-100 + k, 40 + bulge * Math.sin((Math.PI * k) / 20)]);
  const [north, straight, south] = labelAnchors([line(3), line(0), line(-3)]);
  expect(north[1]).toBeGreaterThan(42); // near the top of the northern arc
  expect(south[1]).toBeLessThan(38);
  expect(straight[1]).toBeCloseTo(40);
  expect(labelAnchors([line(0)])[0]).toEqual([-90, 40]); // a lone route: its middle
});
