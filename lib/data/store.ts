// Read-only access to the JSON files produced by scripts/ingest.ts.
import airportsJson from "../../data/airports.json";
import distributionsJson from "../../data/distributions.json";
import metaJson from "../../data/meta.json";
import routesJson from "../../data/routes.json";
import { unmetDemand } from "../scoring/score";
import type { AirportMetrics, Distributions, HubSize, RouteRow } from "../scoring/types";

// Unmet demand is derived from the route file, so it is added here rather than at ingest.
const airports: AirportMetrics[] = (airportsJson as Omit<AirportMetrics, "unmetPassengers">[]).map((a) => {
  const routes = getRoutes(a.code);
  const [low, high] = unmetDemand(routes).passengers;
  return { ...a, unmetPassengers: routes.length ? (low + high) / 2 : null };
});
const byCode = new Map(airports.map((a) => [a.code, a]));

export const meta = metaJson as { traffic_window: string; routes_window: string; delays_window: string; gates_as_of: string; generated_at: string; airports: number };

// Traffic and unmet passengers are ranked nationwide, not within the hub size: an investor's upside is an absolute
// number of passengers, and a peer ranking would let a small airport outscore one with fifty times its traffic.
const national = (f: "passengers12m" | "unmetPassengers") => airports.flatMap((a) => (a[f] === null ? [] : [a[f]])).sort((x, y) => x - y);
const nationwide = { passengers12m: national("passengers12m"), unmetPassengers: national("unmetPassengers") };
export const distributions = Object.fromEntries(
  Object.entries(distributionsJson).map(([hub, d]) => [hub, { ...d, ...nationwide }]),
) as Distributions;

export const getAirport = (code: string) => byCode.get(code);

export function listAirports(f: { states?: string[]; hubSizes?: HubSize[]; minPassengers?: number }): AirportMetrics[] {
  return airports.filter((a) =>
    (!f.states?.length || f.states.includes(a.state))
    && (!f.hubSizes?.length || f.hubSizes.includes(a.hub))
    && a.passengers12m >= (f.minPassengers ?? 0));
}

export function getRoutes(code: string): RouteRow[] {
  const rows = (routesJson as unknown as Record<string, [string, string, number, string, number, number, number, number][]>)[code] ?? [];
  return rows.map(([dest, destCountry, distanceMiles, carrier, pax, departures, seats, passengers]) =>
    ({ dest, destCountry, distanceMiles, carrier, passengerService: pax === 1, departures, seats, passengers }));
}
