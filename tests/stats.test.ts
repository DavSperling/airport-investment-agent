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
