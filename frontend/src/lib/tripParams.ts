import type { Place, TripRequest } from "@/api/types";

/**
 * The trip request lives in the URL, so a search is shareable and bookmarkable and works with
 * back/forward. These helpers are the only place that knows the parameter names.
 */
export const INTERVALS = [10, 25, 50] as const;
export type Interval = (typeof INTERVALS)[number];
export const MAX_LOAD_LB = 80_000;

export interface TripFormValues {
  origin: Place | null;
  destination: Place | null;
  departureLocal: string; // "YYYY-MM-DDTHH:MM", wall clock at the origin
  loadLb: string; // raw input text, validated on submit
  intervalMi: Interval;
  hoursOfService: boolean;
}

export type FormErrors = Partial<Record<keyof TripFormValues, string>>;

const DEPARTURE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

function pad(n: number): string {
  return n.toString().padStart(2, "0");
}

/** Next full hour in the browser's clock, formatted for <input type="datetime-local">. */
export function defaultDeparture(now = new Date()): string {
  const d = new Date(now.getTime());
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function emptyForm(): TripFormValues {
  return {
    origin: null,
    destination: null,
    departureLocal: defaultDeparture(),
    loadLb: "40000",
    intervalMi: 25,
    hoursOfService: true,
  };
}

function parsePlace(sp: URLSearchParams, prefix: "from" | "to"): Place | null {
  const label = sp.get(prefix);
  const lat = Number(sp.get(`${prefix}Lat`));
  const lon = Number(sp.get(`${prefix}Lon`));
  if (!label || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return null;
  }
  if (sp.get(`${prefix}Lat`) === null || sp.get(`${prefix}Lon`) === null) return null;
  return { label, lat, lon };
}

/** URL → complete request, or null when the URL does not describe a full valid trip. */
export function requestFromParams(sp: URLSearchParams): TripRequest | null {
  const origin = parsePlace(sp, "from");
  const destination = parsePlace(sp, "to");
  const dep = sp.get("dep");
  const load = Number(sp.get("load"));
  const iv = Number(sp.get("iv"));
  if (!origin || !destination || !dep || !DEPARTURE_RE.test(dep)) return null;
  if (!Number.isFinite(load) || load < 0 || load > MAX_LOAD_LB) return null;
  if (!INTERVALS.includes(iv as Interval)) return null;
  return {
    origin,
    destination,
    departure_local: dep,
    load_lb: load,
    interval_mi: iv as Interval,
    hours_of_service: sp.get("hos") !== "0",
  };
}

export function paramsFromRequest(req: TripRequest): URLSearchParams {
  const round = (x: number) => x.toFixed(5);
  return new URLSearchParams({
    from: req.origin.label,
    fromLat: round(req.origin.lat),
    fromLon: round(req.origin.lon),
    to: req.destination.label,
    toLat: round(req.destination.lat),
    toLon: round(req.destination.lon),
    dep: req.departure_local,
    load: String(req.load_lb),
    iv: String(req.interval_mi ?? 25),
    hos: req.hours_of_service === false ? "0" : "1",
  });
}

/** Stable identity of a request: the react-query key and the "new search" signal. */
export function requestKey(req: TripRequest): string {
  return paramsFromRequest(req).toString();
}

export function formFromRequest(req: TripRequest): TripFormValues {
  return {
    origin: req.origin,
    destination: req.destination,
    departureLocal: req.departure_local,
    loadLb: String(req.load_lb),
    intervalMi: (req.interval_mi ?? 25) as Interval,
    hoursOfService: req.hours_of_service !== false,
  };
}

function parseLoad(text: string): number {
  return Number(text.replace(/[,\s]/g, ""));
}

/** Checked on every keystroke and on submit, so a wrong load is flagged immediately. */
export function loadError(text: string): string | undefined {
  const load = parseLoad(text);
  if (text.trim() === "" || !Number.isFinite(load)) return "Enter the load weight in pounds (numbers only).";
  if (load < 0 || load > MAX_LOAD_LB)
    return `The load must be between 0 and ${MAX_LOAD_LB.toLocaleString("en-US")} lb. ${load.toLocaleString("en-US")} lb is too ${load < 0 ? "low" : "heavy"}.`;
  return undefined;
}

export function validateForm(v: TripFormValues): { errors: FormErrors; request: TripRequest | null } {
  const errors: FormErrors = {};
  if (!v.origin) errors.origin = "Choose a start from the suggestions.";
  if (!v.destination) errors.destination = "Choose a destination from the suggestions.";
  if (
    v.origin &&
    v.destination &&
    Math.abs(v.origin.lat - v.destination.lat) < 0.005 &&
    Math.abs(v.origin.lon - v.destination.lon) < 0.005
  ) {
    errors.destination = "The destination must be different from the start.";
  }
  if (!DEPARTURE_RE.test(v.departureLocal)) errors.departureLocal = "Enter a departure date and time.";
  const loadErr = loadError(v.loadLb);
  if (loadErr) errors.loadLb = loadErr;
  const load = parseLoad(v.loadLb);
  if (Object.keys(errors).length > 0 || !v.origin || !v.destination) return { errors, request: null };
  return {
    errors,
    request: {
      origin: v.origin,
      destination: v.destination,
      departure_local: v.departureLocal,
      load_lb: Math.round(load),
      interval_mi: v.intervalMi,
      hours_of_service: v.hoursOfService,
    },
  };
}
