import { expect, test, vi } from "vitest";
import { fetchWithFallback } from "../lib/data/live";

const ok = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body)));

test("live, then cache within the hour", async () => {
  const f = ok({ a: 1 });
  expect(await fetchWithFallback("u1", () => null, f, 0)).toEqual({ value: { a: 1 }, origin: "live" });
  expect(await fetchWithFallback("u1", () => null, f, 1000)).toEqual({ value: { a: 1 }, origin: "cache" });
  expect(f).toHaveBeenCalledTimes(1);
  expect((await fetchWithFallback("u1", () => null, f, 3_700_000)).origin).toBe("live");
});
test("network failure falls back to the snapshot", async () => {
  const f = vi.fn(async () => { throw new Error("timeout"); });
  expect(await fetchWithFallback("u2", () => "snap", f as unknown as typeof fetch)).toEqual({ value: "snap", origin: "snapshot" });
});
test("HTTP error falls back to the snapshot and is not cached", async () => {
  const bad = vi.fn(async () => new Response("no", { status: 503 }));
  expect((await fetchWithFallback("u3", () => "snap", bad)).origin).toBe("snapshot");
  expect((await fetchWithFallback("u3", () => "snap", ok("fresh"))).origin).toBe("live");
});
