/** Share of the population at or below value, 0..100. `sorted` is the full national peer group, never the queried list. */
export function percentileRank(value: number, sorted: number[]): number {
  if (sorted.length === 0) return 50;
  let n = 0;
  // An airport's own value is in the list. A ratio recomputed at run time can differ from the stored one in its last
  // digit, so equality is taken with a tiny tolerance: otherwise the airport would not count itself.
  const limit = value + Math.abs(value) * 1e-9;
  for (const v of sorted) if (v <= limit) n++;
  return (100 * n) / sorted.length;
}

const phi = (z: number) => Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);

// Normal CDF via the Abramowitz-Stegun erf approximation 7.1.26 (error < 1.5e-7).
function Phi(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

function loadFromDemand(df: number, k: number): number {
  const s = k * df, z = (1 - df) / s;
  return df - s * (phi(z) - z * (1 - Phi(z)));
}

/** Belobaba spill model: share of demand turned away, given an observed average load factor and demand variability k. */
export function spillRate(loadFactor: number, k: number): number {
  let lo = loadFactor, hi = 3; // the demand factor is at least the observed load factor
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (loadFromDemand(mid, k) < loadFactor) lo = mid; else hi = mid;
  }
  const df = (lo + hi) / 2;
  return (df - loadFactor) / df;
}
