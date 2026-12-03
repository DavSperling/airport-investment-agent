// A simple payback screen for a gate expansion. It is not a valuation: no operating cost, no financing,
// no construction period. It answers one question: do the extra passengers ever earn back the build cost?
import type { Tier } from "./types";

/** Used when the analyst does not give a figure. Indicative values from public project announcements and FAA data. */
export const TYPICAL = { gatesAdded: 8, costPerGateUsd: 50e6, revenuePerPassengerUsd: 20, annualGrowthPct: 2.5 };
/** Terminal concessions in the US run about 30 to 40 years. */
export const HORIZON_YEARS = 40;

export interface PaybackInput {
  tier: Tier;
  enplanementsNow: number; // departing passengers a year today
  unmetNow: [number, number]; // passengers turned away today, low and high estimate
  capacityPerGate: number; // passengers a new gate can board in a year
  gatesAdded: number; costPerGateUsd: number; revenuePerPassengerUsd: number; annualGrowthPct: number;
}

export function estimatePayback(i: PaybackInput) {
  const capexUsd = i.gatesAdded * i.costPerGateUsd;
  const capacityAdded = i.gatesAdded * i.capacityPerGate;
  const g = i.annualGrowthPct / 100;

  // Passengers the new gates carry in year t: what is turned away today plus the growth since, up to their capacity.
  // Under a legal cap on passengers or on gates no passenger can be added, whatever the demand.
  const gained = (unmet: number, t: number) =>
    i.tier === "blocked" || t === 0 ? 0 : Math.round(Math.min(capacityAdded, unmet + i.enplanementsNow * ((1 + g) ** t - 1)));

  const series: { year: number; gainedLow: number; gainedHigh: number; cumulativeLowUsd: number; cumulativeHighUsd: number }[] = [];
  let cumLow = 0, cumHigh = 0;
  for (let year = 0; year <= HORIZON_YEARS; year++) {
    const gainedLow = gained(i.unmetNow[0], year), gainedHigh = gained(i.unmetNow[1], year);
    cumLow += gainedLow * i.revenuePerPassengerUsd; cumHigh += gainedHigh * i.revenuePerPassengerUsd;
    series.push({ year, gainedLow, gainedHigh, cumulativeLowUsd: Math.round(cumLow), cumulativeHighUsd: Math.round(cumHigh) });
  }

  const firstYear = (ok: (s: (typeof series)[number]) => boolean) => series.find((s) => s.year > 0 && ok(s))?.year ?? null;
  return {
    capexUsd, capacityAdded, series,
    /** [best case, worst case]; null means not within the horizon. */
    paybackYears: [firstYear((s) => s.cumulativeHighUsd >= capexUsd), firstYear((s) => s.cumulativeLowUsd >= capexUsd)] as [number | null, number | null],
    yearsToFill: [firstYear((s) => s.gainedHigh >= capacityAdded), firstYear((s) => s.gainedLow >= capacityAdded)] as [number | null, number | null],
    revenueAtFullUseUsd: i.tier === "blocked" ? 0 : capacityAdded * i.revenuePerPassengerUsd,
  };
}
