// The figures the design document and the evaluation report quote, pinned on the preloaded data.
// A new ingest (one more month of traffic) moves them: update this file and docs/DESIGN.md together.
import { beforeAll, expect, test, vi } from "vitest";
import airports from "../data/airports.json";
import published from "../data/published-gates.json";
import { POST as chat } from "../app/api/chat/route";
import { POST as score } from "../app/api/score/route";
import { distributions, getAirport, getRoutes, listAirports } from "../lib/data/store";
import { longHaulShare } from "../lib/scoring/routes";
import { indicatorValue, scoreAirport, tierOf, unmetDemand } from "../lib/scoring/score";

beforeAll(() => { vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); })); vi.stubEnv("ACCESS_CODE", "secret"); });
const tier = (code: string) => tierOf(getAirport(code)!, distributions);

test("Anchorage: long-haul share with and without cargo, at both thresholds", () => {
  const anc = getRoutes("ANC"), pct = (miles: number, cargo: boolean) => Math.round(longHaulShare(anc, miles, cargo)! * 1000) / 10;
  expect([pct(2485, true), pct(2485, false), pct(3000, true), pct(3000, false)]).toEqual([41.1, 9.5, 29.2, 2.7]);
});

test("San Francisco: unmet demand in passengers and in equivalent flights", () => {
  const u = unmetDemand(getRoutes("SFO"));
  expect(u.passengers).toEqual([702210, 3496452]);
  expect(u.flightsPerYear).toEqual([4424, 22643]);
});

test("the named airports land in the tier the document says", () => {
  expect(["SNA", "DAL"].map(tier)).toEqual(["blocked", "blocked"]); // passenger cap, gate cap
  expect(["JFK", "LGA", "DCA", "EWR", "ORD", "SFO"].map(tier)).toEqual(Array(6).fill("airfield_or_slots"));
  expect(["BNA", "AUS", "PHX", "SAV"].map(tier)).toEqual(Array(4).fill("candidate"));
  expect(["IAD", "BOS", "MKE", "BTV"].map(tier)).toEqual(Array(4).fill("no_need"));
});

test("gate use and the best-scoring candidates quoted in the document", () => {
  const perGate = (code: string) => Math.round(indicatorValue(getAirport(code)!, "paxPerGate")! / 1000);
  expect([perGate("BNA"), perGate("AUS"), perGate("IAD")]).toEqual([259, 277, 105]);
  const best = listAirports({}).filter((a) => tierOf(a, distributions) === "candidate")
    .map((a) => ({ code: a.code, score: scoreAirport(a, distributions).score })).sort((x, y) => y.score - x.score).slice(0, 4);
  expect(best).toEqual([{ code: "PHX", score: 86.6 }, { code: "AUS", score: 84.5 }, { code: "SJU", score: 82.7 }, { code: "BNA", score: 81.3 }]);
});

test("every published gate count belongs to a small hub, has a source link, and is the one in the data", () => {
  const byCode = new Map(airports.map((a) => [a.code, a]));
  const entries = Object.entries(published as Record<string, { gates: number; source: string }>);
  expect(entries).toHaveLength(70);
  for (const [code, p] of entries) {
    expect(byCode.get(code)?.hub, code).toBe("small");
    expect(byCode.get(code)?.gates, code).toBe(p.gates);
    expect(Number.isInteger(p.gates) && p.gates > 0 && p.gates < 60, code).toBe(true);
    expect(p.source, code).toMatch(/^https:\/\//);
  }
});

const post = (body: unknown, code = "secret") => new Request("http://x", { method: "POST", headers: { "x-access-code": code, "Content-Type": "application/json" }, body: JSON.stringify(body) });

test("the chat route refuses a wrong access code and a malformed conversation", async () => {
  expect((await chat(post({ messages: [{ role: "user", content: "hi" }] }, "wrong!"))).status).toBe(401);
  expect((await chat(post({ messages: [] }))).status).toBe(400);
  expect((await chat(post({ messages: [{ role: "system", content: "hi" }] }))).status).toBe(400);
});

test("the score route re-ranks without the model: tiers first, then the score", async () => {
  expect((await score(post({ codes: ["BNA"] }, "wrong!"))).status).toBe(401);
  expect((await score(post({ codes: "BNA" }))).status).toBe(400);
  const res = await score(post({ codes: ["SNA", "IAD", "SFO", "BNA", "AUS"], weights: { demand: 1, saturation: 1, risk: 1 } }));
  const rows = ((await res.json()) as { data: { rows: { code: string; tier: string; score: number }[] } }).data.rows;
  expect(rows.map((r) => r.code)).toEqual(["AUS", "BNA", "SFO", "IAD", "SNA"]); // candidates by score, then limited, no need, blocked
  expect(rows[4].score).toBeGreaterThan(rows[2].score); // a blocked airport stays last whatever its score
});
