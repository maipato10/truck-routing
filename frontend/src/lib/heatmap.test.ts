import { describe, expect, it } from "vitest";
import { plan } from "@/test/fixtures";
import { heatmapCells, hourTimestamp, levelCounts, levelsAt } from "./heatmap";

const hm = plan().heatmap;

describe("heatmap", () => {
  it("builds one square polygon per cell with the index as feature id", () => {
    const fc = heatmapCells(hm);
    expect(fc.features).toHaveLength(2);
    expect(fc.features[1].id).toBe(1);
    const ring = fc.features[0].geometry.coordinates[0];
    expect(ring[0]).toEqual([-100.1, 39.9]);
    expect(ring[2]).toEqual([-99.9, 40.1]);
  });

  it("reads levels per hour and layer, unknown as -1", () => {
    expect(Array.from(levelsAt(hm, "combined", 0))).toEqual([0, -1]);
    expect(Array.from(levelsAt(hm, "combined", 2))).toEqual([3, 4]);
    expect(Array.from(levelsAt(hm, "rain", 2))).toEqual([3, 4]);
  });

  it("reuses the output buffer (no allocation per slider frame)", () => {
    const buf = new Int8Array(2);
    expect(levelsAt(hm, "wind", 1, buf)).toBe(buf);
  });

  it("counts cells per level", () => {
    expect(levelCounts(levelsAt(hm, "combined", 0))).toEqual([1, 0, 0, 0, 0, 1]);
  });

  it("maps slider hour to an absolute time", () => {
    expect(new Date(hourTimestamp(hm, 2)).toISOString()).toBe("2026-01-01T14:00:00.000Z");
  });
});
