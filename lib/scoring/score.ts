import { percentileRank, spillRate } from "./stats";
import type { AirportMetrics, Distributions, HubSize, Indicator, RouteRow, Tier, Weights } from "./types";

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
  gateUse: 50, // a hub whose gates board more than half of the same-size hubs' gates counts as a full terminal
  enplanementsPerGate: 100_000, // the least a new gate is assumed to board in a year, for the payback (ACRP Report 25 worked example)
  spillK: [0.2, 0.35] as const,
  revenuePerPassengerUsd: [19, 20] as const,
};

// Gates are counted for the hubs: from OpenStreetMap at large and medium hubs (65 of 66), from published figures at
// small hubs (70 of 79), where the map is too incomplete. Non-hubs, and a hub with no count, keep the load-factor rule.
export const GATE_HUBS: HubSize[] = ["large", "medium", "small"];

/** Raw value of an indicator for one airport; null when an input is missing. */
export function indicatorValue(m: AirportMetrics, i: Indicator): number | null {
  switch (i) {
    case "paxPerAcre": return m.acreage ? m.passengers12m / m.acreage : null;
    case "paxPerGate": return GATE_HUBS.includes(m.hub) && m.gates ? m.passengers12m / m.gates : null;
    default: return m[i] ?? null;
  }
}

/** 0..100: percentile among all US airports of the same hub size (nationwide for unmet passengers and land use). Null when an input is missing. */
export function indicatorPercentile(m: AirportMetrics, i: Indicator, dist: Distributions): number | null {
  const v = indicatorValue(m, i), pop = dist[m.hub]?.[i];
  return v === null || !pop || pop.length === 0 ? null : percentileRank(v, pop);
}

const DELAY: Indicator[] = ["taxiOutMin", "depDelayedShare", "nasDelayMinPerFlight"];

export function congestionLevel(m: AirportMetrics, dist: Distributions): CongestionLevel {
  const ps = DELAY.map((i) => indicatorPercentile(m, i, dist)).filter((p): p is number => p !== null);
  if (ps.length === 0) return "unknown";
  const n = ps.filter((p) => p >= THRESHOLDS.topQuartile).length;
  return n >= 2 ? "high" : n === 1 ? "moderate" : "low";
}

/** Whether the terminal looks full, and on which measure: gate use where gates are counted, how full the planes are elsewhere. */
export function saturationSign(m: AirportMetrics, dist: Distributions): { basis: "gates" | "load_factor"; met: boolean } {
  const p = indicatorPercentile(m, "paxPerGate", dist);
  return p !== null ? { basis: "gates", met: p > THRESHOLDS.gateUse } : { basis: "load_factor", met: m.loadFactor >= THRESHOLDS.loadFactor };
}

export function tierOf(m: AirportMetrics, dist: Distributions): Tier {
  const has = (t: string) => m.constraints.some((c) => c.type === t);
  if (has("passenger_cap") || has("gate_cap")) return "blocked";
  // A documented runway limit counts as binding as soon as delays stand out from peers on at least one measure.
  if (has("slots") || (has("runway") && ["moderate", "high"].includes(congestionLevel(m, dist)))) return "airfield_or_slots";
  const growing = (m.growth12m ?? 0) > 0 || (m.growthVs2019 ?? 0) > 0;
  return growing && saturationSign(m, dist).met ? "candidate" : "no_need";
}

// Saturation is pressure a terminal can relieve: busy gates (full planes where gates are not counted) and passengers turned away.
// Airfield delays are a risk instead: they mean runways or airspace, not the terminal, bind first.
// Late departures stay out of the score: most of their causes are the airlines' own.
const GROUPS: Record<keyof Weights, Indicator[]> = {
  demand: ["passengers12m", "growthVs2019"],
  saturation: ["loadFactor", "unmetPassengers"],
  risk: ["topCarrierShare", "taxiOutMin", "nasDelayMinPerFlight"],
};

/** 0..100. Depends only on the airport and the national distributions, never on the list it is queried with. */
export function scoreAirport(m: AirportMetrics, dist: Distributions, weights: Weights = DEFAULT_WEIGHTS) {
  const missing: Indicator[] = [];
  const subScores = {} as Record<keyof Weights, number | null>;
  for (const g of Object.keys(GROUPS) as (keyof Weights)[]) {
    const ps: number[] = [];
    // Saturation uses the same terminal measure as the tier rule: gate use where gates are counted, load factor elsewhere.
    const byGates = saturationSign(m, dist).basis === "gates";
    const indicators = g === "saturation" && byGates ? GROUPS[g].map((i) => (i === "loadFactor" ? "paxPerGate" : i)) : GROUPS[g];
    if (g === "saturation" && !byGates && GATE_HUBS.includes(m.hub)) missing.push("paxPerGate"); // a hub scored on its planes for lack of a gate count
    for (const i of indicators) {
      const p = indicatorPercentile(m, i, dist);
      if (p === null) missing.push(i);
      else ps.push(g === "risk" ? 100 - p : p); // a dominant carrier or a congested airfield is a risk: lower is better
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
