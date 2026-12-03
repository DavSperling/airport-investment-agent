import type { RouteRow } from "./types";

const sum = (rows: RouteRow[]) => rows.reduce((s, r) => s + r.departures, 0);
const scope = (rows: RouteRow[], includeCargo: boolean) => (includeCargo ? rows : rows.filter((r) => r.passengerService));

/** Share of departures flown beyond thresholdMiles. Null when there are no departures in scope. */
export function longHaulShare(rows: RouteRow[], thresholdMiles: number, includeCargo: boolean): number | null {
  const s = scope(rows, includeCargo), total = sum(s);
  return total === 0 ? null : sum(s.filter((r) => r.distanceMiles > thresholdMiles)) / total;
}

export function topCarrierShare(rows: RouteRow[]): number | null {
  const total = sum(rows);
  if (total === 0) return null;
  const by = new Map<string, number>();
  for (const r of rows) by.set(r.carrier, (by.get(r.carrier) ?? 0) + r.departures);
  return Math.max(...by.values()) / total;
}

// 2,485 mi = 4,000 km (Eurocontrol long-haul); 3,000 mi = US carrier usage.
const BANDS: [string, number][] = [["< 500 mi", 500], ["500-1,500 mi", 1500], ["1,500-2,485 mi", 2485], ["2,485-3,000 mi", 3000], ["> 3,000 mi", Infinity]];

export type GroupBy = "distance_band" | "destination" | "carrier";

export function breakdownRoutes(rows: RouteRow[], groupBy: GroupBy, includeCargo: boolean) {
  const s = scope(rows, includeCargo), total = sum(s);
  const key = (r: RouteRow) =>
    groupBy === "destination" ? r.dest : groupBy === "carrier" ? r.carrier : BANDS.find(([, max]) => r.distanceMiles <= max)![0];
  const by = new Map<string, { departures: number; seats: number; passengers: number }>();
  for (const r of s) {
    const g = by.get(key(r)) ?? { departures: 0, seats: 0, passengers: 0 };
    g.departures += r.departures; g.seats += r.seats; g.passengers += r.passengers;
    by.set(key(r), g);
  }
  return [...by]
    .map(([group, g]) => ({ group, ...g, share: total ? g.departures / total : 0, loadFactor: g.seats ? g.passengers / g.seats : null }))
    .sort((a, b) => b.departures - a.departures);
}
