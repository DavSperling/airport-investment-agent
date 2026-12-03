import { expect, test } from "vitest";
import { breakdownRoutes, longHaulShare, topCarrierShare } from "../lib/scoring/routes";
import type { RouteRow } from "../lib/scoring/types";

const r = (dest: string, miles: number, dep: number, pax: boolean, carrier = "AS"): RouteRow =>
  ({ dest, destCountry: "US", distanceMiles: miles, carrier, passengerService: pax, departures: dep, seats: dep * 150, passengers: dep * 120 });
const rows = [r("SEA", 1450, 60, true), r("NRT", 3400, 30, false, "5Y"), r("ORD", 2850, 10, true)];

test("long-haul share depends on threshold and cargo", () => {
  expect(longHaulShare(rows, 2485, true)).toBeCloseTo(0.4);
  expect(longHaulShare(rows, 3000, true)).toBeCloseTo(0.3);
  expect(longHaulShare(rows, 2485, false)).toBeCloseTo(10 / 70);
});
test("empty input gives null, not NaN", () => {
  expect(longHaulShare([], 2485, true)).toBeNull();
});
test("top carrier share", () => {
  expect(topCarrierShare(rows)).toBeCloseTo(0.7);
});
test("breakdown by distance band sums to 1", () => {
  const b = breakdownRoutes(rows, "distance_band", true);
  expect(b.reduce((s, x) => s + x.share, 0)).toBeCloseTo(1);
});
