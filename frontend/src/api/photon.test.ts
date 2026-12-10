import { afterEach, expect, it, vi } from "vitest";
import { placesFromFeatures, searchPlaces } from "./photon";

const feature = (name: string, props: Record<string, string> = {}, coords = [-96.8, 32.78]) => ({
  geometry: { coordinates: coords },
  properties: { name, countrycode: "US", state: "Texas", ...props },
});

afterEach(() => vi.unstubAllGlobals());

it("keeps US places only, labels them like the server and shows a label once", () => {
  const places = placesFromFeatures(
    [
      feature("Dallas"),
      feature("Dallas"), // OSM often has the same place twice
      feature("Dallas", { countrycode: "CA", state: "Ontario" }),
      feature("", { housenumber: "1600", street: "Main St", city: "Dallas" }),
    ],
    5,
  );
  expect(places.map((p) => p.label)).toEqual(["Dallas, Texas", "1600 Main St, Dallas, Texas"]);
  expect(places[0]).toMatchObject({ lat: 32.78, lon: -96.8 });
});

it("searches cities first, then every layer if nothing is found", async () => {
  const urls: URL[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      expect(init?.referrerPolicy).toBe("no-referrer"); // Photon refuses *.vercel.app referrers
      urls.push(new URL(url));
      const features = urls.length === 1 ? [] : [feature("Port of Houston")];
      return Promise.resolve(new Response(JSON.stringify({ features })));
    }),
  );
  const places = await searchPlaces("Port of Hou");
  expect(urls[0].searchParams.getAll("layer")).toEqual(["city"]);
  expect(urls[0].searchParams.get("bbox")).toBe("-170,18,-66,72");
  expect(urls[1].searchParams.getAll("layer")).toEqual([]);
  expect(places[0].label).toBe("Port of Houston, Texas");
});
