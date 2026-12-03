// Live public APIs with a short timeout, a one-hour memory cache and a local snapshot as last resort.
export type Origin = "live" | "cache" | "snapshot";

const cache = new Map<string, { at: number; value: unknown }>();
const HOUR = 3_600_000;

export async function fetchWithFallback<T>(
  url: string, snapshot: () => T, fetchImpl: typeof fetch = fetch, now: number = Date.now(),
): Promise<{ value: T; origin: Origin }> {
  const hit = cache.get(url);
  if (hit && now - hit.at < HOUR) return { value: hit.value as T, origin: "cache" };
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const value = (await res.json()) as T;
    cache.set(url, { at: now, value });
    return { value, origin: "live" };
  } catch {
    return { value: snapshot(), origin: "snapshot" };
  }
}

export type MonthRow = { reporting_month: string; total_departures: string; total_passengers: string; total_seats: string };

/** Latest 12 months of traffic for one airport from the BTS open-data API. Null snapshot means "use the preloaded figures". */
export function latestTraffic(code: string, fetchImpl: typeof fetch = fetch) {
  const url = "https://data.bts.gov/resource/r495-tyji.json?" + new URLSearchParams({
    origin_airport_code: code, $select: "reporting_month,total_departures,total_passengers,total_seats",
    $order: "reporting_month DESC", $limit: "12",
  });
  return fetchWithFallback<MonthRow[] | null>(url, () => null, fetchImpl);
}
