import { describe, expect, it } from "vitest";
import {
  defaultDeparture,
  emptyForm,
  loadError,
  paramsFromRequest,
  requestFromParams,
  requestKey,
  validateForm,
} from "./tripParams";

const CHI = { label: "Chicago, IL", lat: 41.8781, lon: -87.6298 };
const DEN = { label: "Denver, CO", lat: 39.7392, lon: -104.9903 };

describe("URL round trip", () => {
  it("serialises and parses a full request", () => {
    const req = {
      origin: CHI,
      destination: DEN,
      departure_local: "2026-12-10T15:00",
      load_lb: 45000,
      interval_mi: 10 as const,
      hours_of_service: false,
    };
    const parsed = requestFromParams(paramsFromRequest(req));
    expect(parsed).toEqual(req);
    expect(requestKey(parsed!)).toBe(requestKey(req));
  });

  it.each([
    ["missing destination", "from=A&fromLat=1&fromLon=2&dep=2026-12-10T15:00&load=1&iv=25"],
    ["bad interval", "from=A&fromLat=1&fromLon=2&to=B&toLat=3&toLon=4&dep=2026-12-10T15:00&load=1&iv=15"],
    ["overweight", "from=A&fromLat=1&fromLon=2&to=B&toLat=3&toLon=4&dep=2026-12-10T15:00&load=90000&iv=25"],
    ["bad latitude", "from=A&fromLat=99&fromLon=2&to=B&toLat=3&toLon=4&dep=2026-12-10T15:00&load=1&iv=25"],
    ["bad date", "from=A&fromLat=1&fromLon=2&to=B&toLat=3&toLon=4&dep=tomorrow&load=1&iv=25"],
  ])("rejects %s", (_name, qs) => {
    expect(requestFromParams(new URLSearchParams(qs))).toBeNull();
  });
});

describe("validateForm", () => {
  it("requires places chosen from suggestions", () => {
    const { errors, request } = validateForm(emptyForm());
    expect(request).toBeNull();
    expect(errors.origin).toBeDefined();
    expect(errors.destination).toBeDefined();
  });

  it("normalises the load and builds a request", () => {
    const { errors, request } = validateForm({ ...emptyForm(), origin: CHI, destination: DEN, loadLb: "45,000" });
    expect(errors).toEqual({});
    expect(request?.load_lb).toBe(45000);
  });

  it.each(["-5", "80001", "", "heavy"])("rejects load %j", (loadLb) => {
    expect(validateForm({ ...emptyForm(), origin: CHI, destination: DEN, loadLb }).errors.loadLb).toBeDefined();
  });

  it("rejects identical origin and destination", () => {
    expect(validateForm({ ...emptyForm(), origin: CHI, destination: CHI }).errors.destination).toMatch(/differ/);
  });
});

it("defaults departure to the next full hour", () => {
  expect(defaultDeparture(new Date(2026, 11, 10, 14, 37))).toBe("2026-12-10T15:00");
  expect(defaultDeparture(new Date(2026, 11, 31, 23, 5))).toBe("2027-01-01T00:00");
});

describe("load weight is checked as the user types", () => {
  it("accepts 0 to 80,000 lb, with or without commas", () => {
    expect(loadError("0")).toBeUndefined();
    expect(loadError("80,000")).toBeUndefined();
  });
  it("explains what is wrong", () => {
    expect(loadError("40000000")).toBe("The load must be between 0 and 80,000 lb. 40,000,000 lb is too heavy.");
    expect(loadError("-5")).toMatch(/too low/);
    expect(loadError("abc")).toBe("Enter the load weight in pounds (numbers only).");
    expect(loadError("")).toBe("Enter the load weight in pounds (numbers only).");
  });
});
