import type { Place } from "./types";

/**
 * Place search from the user's browser (ADR-024): Photon refuses requests from shared cloud
 * addresses, but answers browsers. Mirrors backend/providers/photon.py: US only, cities first
 * for plain words, streets and house numbers when the text has a digit, same-label places once,
 * and every layer if the city search finds nothing.
 */

const PHOTON_URL = "https://photon.komoot.io";
const US_BBOX = "-170,18,-66,72";
const PLACE_LAYERS = ["city"];
const ADDRESS_LAYERS = ["house", "street", "city"];

interface PhotonFeature {
  geometry?: { coordinates?: number[] };
  properties?: Record<string, string | undefined>;
}

export class PlaceSearchError extends Error {}

export function featureToPlace(f: PhotonFeature): Place | null {
  const c = f.geometry?.coordinates;
  const p = f.properties ?? {};
  if (!c || c.length < 2) return null;
  const street = [p.housenumber, p.street].filter(Boolean).join(" ");
  const parts = [p.name || street, p.city !== p.name ? p.city : undefined, p.state];
  const label = [...new Set(parts.filter((x): x is string => Boolean(x)))].join(", ");
  return { label: label || "Unnamed place", lat: c[1], lon: c[0] };
}

export function placesFromFeatures(features: PhotonFeature[], limit: number): Place[] {
  const byLabel = new Map<string, Place>();
  for (const f of features) {
    if (String(f.properties?.countrycode ?? "").toUpperCase() !== "US") continue;
    const place = featureToPlace(f);
    if (place && !byLabel.has(place.label)) byLabel.set(place.label, place);
  }
  return [...byLabel.values()].slice(0, limit);
}

async function search(q: string, limit: number, layers: string[] | null, signal?: AbortSignal): Promise<Place[]> {
  const params = new URLSearchParams({ q, limit: String(limit * 2), lang: "en", bbox: US_BBOX });
  for (const layer of layers ?? []) params.append("layer", layer);
  let res: Response;
  try {
    // No Referer: Photon refuses requests whose Referer is a *.vercel.app site (403), and it does
    // not need to know which page asked. The CORS Origin header is still sent and accepted.
    res = await fetch(`${PHOTON_URL}/api/?${params}`, { signal, referrerPolicy: "no-referrer" });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new PlaceSearchError("Place search is unavailable. Check your connection.");
  }
  if (!res.ok) throw new PlaceSearchError(`Place search is unavailable (${res.status}).`);
  const data = (await res.json()) as { features?: PhotonFeature[] };
  return placesFromFeatures(data.features ?? [], limit);
}

export async function searchPlaces(q: string, limit = 5, signal?: AbortSignal): Promise<Place[]> {
  const places = await search(q, limit, /\d/.test(q) ? ADDRESS_LAYERS : PLACE_LAYERS, signal);
  return places.length ? places : search(q, limit, null, signal);
}
