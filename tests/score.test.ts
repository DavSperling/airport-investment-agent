import { expect, test } from "vitest";
import { congestionLevel, landAlert, scoreAirport, tierOf, unmetDemand } from "../lib/scoring/score";
import type { AirportMetrics, Distributions, Indicator } from "../lib/scoring/types";

const range = (min: number, max: number) => Array.from({ length: 100 }, (_, i) => min + ((max - min) * i) / 99);
const pop: Record<Indicator, number[]> = {
  passengers12m: range(1e6, 1e8), growthVs2019: range(-0.3, 0.3), loadFactor: range(0.6, 0.9),
  taxiOutMin: range(10, 30), depDelayedShare: range(0.1, 0.3), nasDelayMinPerFlight: range(1, 6),
  paxPerAcre: range(500, 25_000), paxPerGate: range(50_000, 300_000), topCarrierShare: range(0.2, 0.9), unmetPassengers: range(0, 3e6),
};
const dist: Distributions = { large: pop, medium: pop, small: pop, nonhub: pop };

const m = (o: Partial<AirportMetrics> = {}): AirportMetrics => ({
  code: "TST", name: "Test", state: "CA", hub: "large", passengers12m: 1.5e7, departures12m: 200_000,
  growthVs2019: 0, growth12m: 0, loadFactor: 0.75, taxiOutMin: 15, depDelayedShare: 0.15, nasDelayMinPerFlight: 2,
  acreage: 3000, gates: null, topCarrierShare: 0.4, unmetPassengers: 500_000, constraints: [], ...o,
});
const HIGH = { taxiOutMin: 29, depDelayedShare: 0.29, nasDelayMinPerFlight: 5.9 };
const LOW = { taxiOutMin: 11, depDelayedShare: 0.11, nasDelayMinPerFlight: 1.1 };
const c = (type: "passenger_cap" | "slots" | "runway") => [{ type, note: "", source: "" }];

test("congestion levels", () => {
  expect(congestionLevel(m(HIGH), dist)).toBe("high");
  expect(congestionLevel(m({ ...LOW, taxiOutMin: 29 }), dist)).toBe("moderate");
  expect(congestionLevel(m(LOW), dist)).toBe("low");
  expect(congestionLevel(m({ taxiOutMin: null, depDelayedShare: null, nasDelayMinPerFlight: null }), dist)).toBe("unknown");
});
test("passenger cap is blocked regardless of demand", () => {
  expect(tierOf(m({ constraints: c("passenger_cap"), loadFactor: 0.9, growthVs2019: 0.2 }), dist)).toBe("blocked");
});
test("slots are constrained, not blocked", () => {
  expect(tierOf(m({ constraints: c("slots") }), dist)).toBe("airfield_or_slots");
});
test("runway constraint bites only when delays stand out", () => {
  expect(tierOf(m({ constraints: c("runway"), ...HIGH }), dist)).toBe("airfield_or_slots");
  expect(tierOf(m({ constraints: c("runway"), ...LOW, taxiOutMin: 29 }), dist)).toBe("airfield_or_slots");
  expect(tierOf(m({ constraints: c("runway"), ...LOW, loadFactor: 0.85, growth12m: 0.05 }), dist)).toBe("candidate");
});
test("growing and saturated is a candidate; shrinking or slack is not", () => {
  expect(tierOf(m({ loadFactor: 0.85, growthVs2019: 0.1 }), dist)).toBe("candidate");
  expect(tierOf(m({ loadFactor: 0.85, growthVs2019: -0.2, growth12m: -0.05 }), dist)).toBe("no_need");
  expect(tierOf(m({ loadFactor: 0.7, growthVs2019: 0.1 }), dist)).toBe("no_need");
});
test("at a hub with a gate count, gate use decides saturation instead of load factor", () => {
  // 15M passengers: 60 gates board 250,000 each (above the peer median of 175,000), 150 gates board 100,000 each
  expect(tierOf(m({ gates: 60, loadFactor: 0.7, growthVs2019: 0.1 }), dist)).toBe("candidate");
  expect(tierOf(m({ gates: 150, loadFactor: 0.85, growthVs2019: 0.1 }), dist)).toBe("no_need");
  // non-hub airports, and hubs with no gate count, keep the load-factor rule
  expect(tierOf(m({ hub: "nonhub", gates: 150, loadFactor: 0.85, growthVs2019: 0.1 }), dist)).toBe("candidate");
  expect(tierOf(m({ gates: null, loadFactor: 0.85, growthVs2019: 0.1 }), dist)).toBe("candidate");
});
test("the gate rule takes the busier half of the hubs, and a legal cap on gates blocks", () => {
  const four = { ...dist, large: { ...pop, paxPerGate: [100_000, 200_000, 300_000, 400_000] } };
  const at = (perGate: number) => tierOf(m({ gates: 1.5e7 / perGate, growthVs2019: 0.1 }), four);
  expect(at(200_000)).toBe("no_need"); // exactly half of the hubs board as much or less: not the busier half
  expect(at(300_000)).toBe("candidate");
  expect(tierOf(m({ gates: 20, growthVs2019: 0.1, constraints: [{ type: "gate_cap", note: "", source: "" }] }), dist)).toBe("blocked");
});
test("at a hub with a gate count, the saturation score reads the gates, not the planes", () => {
  const busy = scoreAirport(m({ gates: 60 }), dist), quiet = scoreAirport(m({ gates: 150 }), dist);
  expect(busy.subScores.saturation).toBeGreaterThan(quiet.subScores.saturation!);
  expect(scoreAirport(m({ gates: 60, loadFactor: 0.9 }), dist).score).toBe(busy.score); // load factor no longer moves it
  expect(busy.missing).toEqual([]);
  expect(scoreAirport(m({ hub: "nonhub", gates: 60 }), dist).score).toBe(scoreAirport(m({ hub: "nonhub" }), dist).score); // non-hub airports: unchanged
});
test("score is monotonic in load factor and bounded", () => {
  expect(scoreAirport(m({ loadFactor: 0.88 }), dist).score).toBeGreaterThan(scoreAirport(m({ loadFactor: 0.8 }), dist).score);
  const s = scoreAirport(m(), dist, { demand: 1, saturation: 0, risk: 0 }).score;
  expect(s).toBeGreaterThanOrEqual(0);
  expect(s).toBeLessThanOrEqual(100);
});
test("a dominant carrier lowers the score", () => {
  expect(scoreAirport(m({ topCarrierShare: 0.85 }), dist).score).toBeLessThan(scoreAirport(m({ topCarrierShare: 0.3 }), dist).score);
});
test("passengers turned away raise the score; a congested airfield lowers it", () => {
  expect(scoreAirport(m({ unmetPassengers: 2.5e6 }), dist).score).toBeGreaterThan(scoreAirport(m({ unmetPassengers: 50_000 }), dist).score);
  expect(scoreAirport(m(HIGH), dist).score).toBeLessThan(scoreAirport(m(LOW), dist).score);
});
test("a missing delay measure is reported, not guessed", () => {
  const r = scoreAirport(m({ taxiOutMin: null }), dist);
  expect(r.missing).toEqual(["paxPerGate", "taxiOutMin"]); // the test airport is a large hub with no gate count
  expect(r.subScores.risk).not.toBeNull();
});
test("unmet demand is a range, ignores cargo, and rises with load factor", () => {
  const route = (lf: number, pax = true) => ({ dest: "X", destCountry: "US", distanceMiles: 500, carrier: "AA", passengerService: pax, departures: 100, seats: 10_000, passengers: 10_000 * lf });
  const a = unmetDemand([route(0.8)]), b = unmetDemand([route(0.9)]);
  expect(a.passengers[0]).toBeLessThan(a.passengers[1]);
  expect(b.passengers[1]).toBeGreaterThan(a.passengers[1]);
  expect(unmetDemand([route(0.9, false)]).passengers).toEqual([0, 0]);
});
test("land alert for dense airports", () => {
  expect(landAlert(m({ acreage: 500, passengers12m: 1.1e7 }), dist)).toBe(true);
  expect(landAlert(m({ acreage: 30_000 }), dist)).toBe(false);
  expect(landAlert(m({ acreage: null }), dist)).toBe(false);
});
test("unmet flights are the turned-away passengers divided by each route's passengers per flight", () => {
  // 100 departures carrying 8,500 passengers: 85 passengers per flight
  const r = { dest: "X", destCountry: "US", distanceMiles: 500, carrier: "AA", passengerService: true, departures: 100, seats: 10_000, passengers: 8_500 };
  const u = unmetDemand([r]);
  expect(Math.abs(u.flightsPerYear[0] - u.passengers[0] / 85)).toBeLessThanOrEqual(1);
  expect(Math.abs(u.flightsPerYear[1] - u.passengers[1] / 85)).toBeLessThanOrEqual(1);
  expect(u.flightsPerYear[0]).toBeLessThan(u.flightsPerYear[1]);
  expect(u.shareOfDepartures[1]).toBeCloseTo(u.flightsPerYear[1] / 100, 2);
  expect(u.flightsPerDay[1]).toBeCloseTo(u.flightsPerYear[1] / 365, 1);
});
test("no passenger routes means no unmet flights, not NaN", () => {
  const u = unmetDemand([]);
  expect(u.flightsPerYear).toEqual([0, 0]);
  expect(u.shareOfDepartures).toEqual([0, 0]);
});
