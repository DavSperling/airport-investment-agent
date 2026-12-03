import { expect, test } from "vitest";
import { percentileRank, spillRate } from "../lib/scoring/stats";

test("percentileRank against a fixed population", () => {
  const pop = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  expect(percentileRank(10, pop)).toBe(100);
  expect(percentileRank(1, pop)).toBe(10);
  expect(percentileRank(0, pop)).toBe(0);
});
test("spillRate reproduces the MIT table", () => {
  expect(spillRate(0.85, 0.35)).toBeCloseTo(0.126, 2);
  expect(spillRate(0.8, 0.2)).toBeCloseTo(0.012, 2);
  expect(spillRate(0.9, 0.3)).toBeCloseTo(0.149, 2);
});
test("spillRate grows with load factor", () => {
  expect(spillRate(0.9, 0.3)).toBeGreaterThan(spillRate(0.8, 0.3));
});
test("an airport counts itself even when its ratio differs in the last digit", () => {
  const stored = 218993.51239669422, recomputed = 218993.51239669425; // the same division, written out and read back
  expect(percentileRank(recomputed, [100_000, stored, 300_000])).toBeCloseTo(66.67, 1);
  expect(percentileRank(stored, [100_000, recomputed, 300_000])).toBeCloseTo(66.67, 1);
  expect(percentileRank(-0.05, [-0.05000000000000001, 0.1])).toBe(50); // also for negative values such as growth
});
test("two airports that really differ stay apart", () => {
  expect(percentileRank(0.8, [0.800001, 0.9])).toBe(0);
});
