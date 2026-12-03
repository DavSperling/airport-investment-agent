import { percentileRank, spillRate } from "./stats";
import type { AirportMetrics, Distributions, Indicator, RouteRow, Tier, Weights } from "./types";

export type CongestionLevel = "low" | "moderate" | "high" | "unknown";

export const DEFAULT_WEIGHTS: Weights = { demand: 1, saturation: 1, risk: 1 };
export const ALT_WEIGHTS: Weights[] = [
  { demand: 0.6, saturation: 0.2, risk: 0.2 },
  { demand: 0.2, saturation: 0.6, risk: 0.2 },
];

// Conventions, not published standards (see docs/DESIGN.md).
export const THRESHOLDS = {
  topQuartile: 75,
  loadFactor: 0.8,
  enplanementsPerGate: 100_000, // ACRP Report 25 worked example
  departuresPerGateDay: 6.5, // ACRP Report 25 worked example
  spillK: [0.2, 0.35] as const,
  revenuePerPassengerUsd: [19, 20] as const,
};

/** Raw value of an indicator for one airport; null when an input is missing. */
export function indicatorValue(m: AirportMetrics, i: Indicator): number | null {
  switch (i) {
    case "paxPerGate": return m.gates ? m.passengers12m / m.gates : null; // passengers12m counts departing passengers, i.e. enplanements
    case "depPerGateDay": return m.gates ? m.departures12m / m.gates / 365 : null;
    case "paxPerAcre": return m.acreage ? m.passengers12m / m.acreage : null;
    default: return m[i];
  }
}

// Gate counts are hand-entered for a few airports only, so there is no national peer group:
// gate indicators are scored against the planning benchmark instead of a percentile.
const BENCHMARK: Partial<Record<Indicator, number>> = {
  paxPerGate: THRESHOLDS.enplanementsPerGate,
  depPerGateDay: THRESHOLDS.departuresPerGateDay,
};

/** 0..100: percentile among all US airports of the same hub size, or share of the benchmark for gate indicators. Null when an input is missing. */
export function indicatorPercentile(m: AirportMetrics, i: Indicator, dist: Distributions): number | null {
  const v = indicatorValue(m, i), pop = dist[m.hub]?.[i], bench = BENCHMARK[i];
  if (v !== null && bench) return Math.min(100, (100 * v) / bench);
  return v === null || !pop || pop.length === 0 ? null : percentileRank(v, pop);
}

const DELAY: Indicator[] = ["taxiOutMin", "depDelayedShare", "nasDelayMinPerFlight"];

export function congestionLevel(m: AirportMetrics, dist: Distributions): CongestionLevel {
  const ps = DELAY.map((i) => indicatorPercentile(m, i, dist)).filter((p): p is number => p !== null);
  if (ps.length === 0) return "unknown";
  const n = ps.filter((p) => p >= THRESHOLDS.topQuartile).length;
  return n >= 2 ? "high" : n === 1 ? "moderate" : "low";
}

export function hasSaturationSign(m: AirportMetrics): boolean {
  const perGate = indicatorValue(m, "paxPerGate"), turns = indicatorValue(m, "depPerGateDay");
  return m.loadFactor >= THRESHOLDS.loadFactor
    || (perGate !== null && perGate > THRESHOLDS.enplanementsPerGate)
    || (turns !== null && turns > THRESHOLDS.departuresPerGateDay);
}

export function tierOf(m: AirportMetrics, dist: Distributions): Tier {
  const has = (t: string) => m.constraints.some((c) => c.type === t);
  if (has("passenger_cap")) return "blocked";
  // A documented runway limit counts as binding as soon as delays stand out from peers on at least one measure.
  if (has("slots") || (has("runway") && ["moderate", "high"].includes(congestionLevel(m, dist)))) return "airfield_or_slots";
  const growing = (m.growth12m ?? 0) > 0 || (m.growthVs2019 ?? 0) > 0;
  return growing && hasSaturationSign(m) ? "candidate" : "no_need";
}

const GROUPS: Record<keyof Weights, Indicator[]> = {
  demand: ["passengers12m", "growthVs2019", "loadFactor"],
  saturation: ["paxPerGate", "depPerGateDay", "taxiOutMin", "depDelayedShare", "nasDelayMinPerFlight"],
  risk: ["topCarrierShare"],
};

/** 0..100. Depends only on the airport and the national distributions, never on the list it is queried with. */
export function scoreAirport(m: AirportMetrics, dist: Distributions, weights: Weights = DEFAULT_WEIGHTS) {
  const missing: Indicator[] = [];
  const subScores = {} as Record<keyof Weights, number | null>;
  for (const g of Object.keys(GROUPS) as (keyof Weights)[]) {
    const ps: number[] = [];
    for (const i of GROUPS[g]) {
      const p = indicatorPercentile(m, i, dist);
      if (p === null) missing.push(i);
      else ps.push(g === "risk" ? 100 - p : p); // a dominant carrier is a risk: lower is better
    }
    subScores[g] = ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null;
  }
  const combine = (w: Weights) => {
    let num = 0, den = 0;
    for (const g of Object.keys(GROUPS) as (keyof Weights)[]) {
      const s = subScores[g], wg = Math.max(0, w[g]);
      if (s !== null) { num += wg * s; den += wg; }
    }
    return den === 0 ? 0 : Math.round((num / den) * 10) / 10;
  };
  return { score: combine(weights), subScores, altScores: ALT_WEIGHTS.map(combine), missing };
}

/**
 * Order-of-magnitude range of demand turned away, from route load factors: in passengers, and as the equivalent
 * number of flights. A turned-away passenger is converted at the route's own average passengers per flight, so
 * the equivalent flights of a route are simply departures x spill / (1 - spill).
 */
export function unmetDemand(routes: RouteRow[]) {
  const [kLow, kHigh] = THRESHOLDS.spillK;
  let low = 0, high = 0, flightsLow = 0, flightsHigh = 0, departures = 0;
  for (const r of routes) {
    if (!r.passengerService || r.seats <= 0 || r.passengers <= 0 || r.departures <= 0) continue;
    const lf = Math.min(r.passengers / r.seats, 0.99);
    const a = spillRate(lf, kLow), b = spillRate(lf, kHigh);
    const paxLow = (r.passengers * a) / (1 - a), paxHigh = (r.passengers * b) / (1 - b);
    const perFlight = r.passengers / r.departures;
    low += paxLow; high += paxHigh;
    flightsLow += paxLow / perFlight; flightsHigh += paxHigh / perFlight;
    departures += r.departures;
  }
  const [rLow, rHigh] = THRESHOLDS.revenuePerPassengerUsd;
  const day = (n: number) => Math.round((n / 365) * 10) / 10;
  const share = (n: number) => (departures ? Math.round((n / departures) * 1000) / 1000 : 0);
  return {
    passengers: [Math.round(low), Math.round(high)],
    revenueUsd: [Math.round(low * rLow), Math.round(high * rHigh)],
    flightsPerYear: [Math.round(flightsLow), Math.round(flightsHigh)],
    flightsPerDay: [day(flightsLow), day(flightsHigh)],
    shareOfDepartures: [share(flightsLow), share(flightsHigh)], // against today's passenger departures
  };
}

export function landAlert(m: AirportMetrics, dist: Distributions): boolean {
  const p = indicatorPercentile(m, "paxPerAcre", dist);
  return p !== null && p >= THRESHOLDS.topQuartile;
}
