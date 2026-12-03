// Read-only access to the JSON files produced by scripts/ingest.ts.
import airportsJson from "../../data/airports.json";
import distributionsJson from "../../data/distributions.json";
import metaJson from "../../data/meta.json";
import routesJson from "../../data/routes.json";
import type { AirportMetrics, Distributions, HubSize, RouteRow } from "../scoring/types";

const airports = airportsJson as AirportMetrics[];
const byCode = new Map(airports.map((a) => [a.code, a]));

export const meta = metaJson as { traffic_window: string; routes_window: string; delays_window: string; generated_at: string; airports: number };
export const distributions = distributionsJson as Distributions;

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
