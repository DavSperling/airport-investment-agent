import { expect, test } from "vitest";
import { estimatePayback, HORIZON_YEARS } from "../lib/scoring/payback";

const base = {
  tier: "candidate" as const, enplanementsNow: 1_000_000, unmetNow: [20_000, 100_000] as [number, number],
  capacityPerGate: 100_000, gatesAdded: 8, costPerGateUsd: 20e6, revenuePerPassengerUsd: 20, annualGrowthPct: 2.5,
};

test("project cost and added capacity", () => {
  const r = estimatePayback(base);
  expect(r.capexUsd).toBe(160e6);
  expect(r.capacityAdded).toBe(800_000);
});
test("passengers gained are capped by the new gates and grow with demand", () => {
  const r = estimatePayback(base);
  // year 1, high case: 100,000 turned away today + 2.5% growth on 1,000,000
  expect(r.series[1].gainedHigh).toBeCloseTo(125_000, -2);
  expect(r.series[HORIZON_YEARS].gainedHigh).toBe(800_000); // full
  for (const y of r.series) expect(y.gainedLow).toBeLessThanOrEqual(y.gainedHigh);
});
test("payback is the first year cumulative revenue covers the cost, best case no later than worst", () => {
  const r = estimatePayback(base);
  const [best, worst] = r.paybackYears;
  expect(best).not.toBeNull();
  expect(worst).not.toBeNull();
  expect(best!).toBeLessThanOrEqual(worst!);
  expect(r.series[best!].cumulativeHighUsd).toBeGreaterThanOrEqual(r.capexUsd);
  expect(r.series[best! - 1].cumulativeHighUsd).toBeLessThan(r.capexUsd);
});
test("more revenue per passenger pays back sooner; a higher cost pays back later", () => {
  const a = estimatePayback(base).paybackYears[1]!;
  expect(estimatePayback({ ...base, revenuePerPassengerUsd: 40 }).paybackYears[1]!).toBeLessThan(a);
  expect(estimatePayback({ ...base, costPerGateUsd: 40e6 }).paybackYears[1]!).toBeGreaterThan(a);
});
test("a legal passenger cap means nothing is gained and the project never pays back", () => {
  const r = estimatePayback({ ...base, tier: "blocked" });
  expect(r.series[HORIZON_YEARS].gainedHigh).toBe(0);
  expect(r.paybackYears).toEqual([null, null]);
});
test("a project that cannot pay back within the horizon says so instead of a number", () => {
  expect(estimatePayback({ ...base, costPerGateUsd: 500e6, revenuePerPassengerUsd: 1 }).paybackYears).toEqual([null, null]);
});
test("years until the new gates are full", () => {
  const r = estimatePayback(base);
  expect(r.yearsToFill[0]).toBeLessThanOrEqual(r.yearsToFill[1]!);
  expect(estimatePayback({ ...base, annualGrowthPct: 0 }).yearsToFill).toEqual([null, null]); // never fills without growth
});
