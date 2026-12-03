import { beforeAll, expect, test, vi } from "vitest";
import { runTool, toolDefinitions } from "../lib/agent/tools";

// No network in tests: the live API "fails", so tools fall back to the preloaded snapshot.
beforeAll(() => { vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); })); });

type Rank = { rows: { code: string; tier: string; score: number; reason: string; saturation: { basis: string; met: boolean } }[] };

test("tool definitions are valid object schemas", () => {
  expect(toolDefinitions.map((t) => t.name)).toEqual(["list_airports", "get_airport_metrics", "get_route_breakdown", "score_airports", "estimate_payback", "ask_user"]);
  for (const t of toolDefinitions) expect(t.input_schema.type).toBe("object");
});
test("every tool states its assumptions, period and sources", async () => {
  const results = await Promise.all([
    runTool("list_airports", { states: ["ME"] }),
    runTool("get_airport_metrics", { codes: ["lax", "SNA"] }),
    runTool("get_route_breakdown", { code: "ANC", group_by: "distance_band", include_cargo: true }),
    runTool("score_airports", { codes: ["PWM"] }),
  ]);
  expect(results.map((r) => r.kind)).toEqual(["airport_list", "metrics", "route_breakdown", "ranking"]);
  for (const r of results) { expect(r.assumptions.length).toBeGreaterThan(0); expect(r.data_as_of).toBeTruthy(); expect(r.sources.length).toBeGreaterThan(0); }
  expect(results[1].assumptions[0]).toContain("snapshot");
});
test("unknown airport and bad input give readable errors", async () => {
  await expect(runTool("get_airport_metrics", { codes: ["ZZZ"] })).rejects.toThrow(/ZZZ/);
  await expect(runTool("get_airport_metrics", { codes: ["LHR"] })).rejects.toThrow(/out-of-scope/);
  await expect(runTool("score_airports", { codes: "SFO" })).rejects.toThrow(/Invalid input/);
  await expect(runTool("nope", {})).rejects.toThrow(/Unknown tool/);
});
test("Santa Ana is blocked, San Francisco is airfield-limited, slot airports are not blocked", async () => {
  const { rows } = (await runTool("score_airports", { codes: ["SNA", "SFO", "JFK", "LGA"] })).data as Rank;
  const tier = Object.fromEntries(rows.map((r) => [r.code, r.tier]));
  expect(tier).toEqual({ SNA: "blocked", SFO: "airfield_or_slots", JFK: "airfield_or_slots", LGA: "airfield_or_slots" });
  expect(rows[rows.length - 1].code).toBe("SNA");
});
test("an airport's score is the same alone or in a list", async () => {
  const alone = ((await runTool("score_airports", { codes: ["SFO"] })).data as Rank).rows[0].score;
  const listed = ((await runTool("score_airports", { codes: ["LAX", "SFO", "BOS"] })).data as Rank).rows.find((r) => r.code === "SFO")!.score;
  expect(alone).toBe(listed);
});
test("every traffic tool reads the same source, so figures agree within one answer", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(Array.from({ length: 12 }, (_, k) => ({
    reporting_month: `2026-${String(12 - k).padStart(2, "0")}-01T00:00:00.000`, total_departures: "1000", total_passengers: "90000", total_seats: "100000",
  }))))));
  try {
    const metrics = ((await runTool("get_airport_metrics", { codes: ["BUR"] })).data as { loadFactor: number }[])[0];
    const ranked = ((await runTool("score_airports", { codes: ["BUR"] })).data as { rows: { loadFactor: number }[] }).rows[0];
    expect(metrics.loadFactor).toBeCloseTo(0.9);
    expect(ranked.loadFactor).toBeCloseTo(0.9);
  } finally {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
  }
});
test("weights change the score", async () => {
  const a = ((await runTool("score_airports", { codes: ["PWM"], weights: { demand: 10, saturation: 0, risk: 0 } })).data as Rank).rows[0].score;
  const b = ((await runTool("score_airports", { codes: ["PWM"], weights: { demand: 0, saturation: 10, risk: 0 } })).data as Rank).rows[0].score;
  expect(a).not.toBe(b);
});
test("Anchorage long-haul share depends on cargo", async () => {
  const d = (await runTool("get_route_breakdown", { code: "ANC", group_by: "distance_band", include_cargo: true })).data as { long_haul_share: { over_3000_miles: { all_flights: number; passenger_only: number } } };
  expect(d.long_haul_share.over_3000_miles.all_flights).toBeGreaterThan(d.long_haul_share.over_3000_miles.passenger_only * 2);
});
test("New England list contains the expected airports", async () => {
  const rows = (await runTool("list_airports", { states: ["CT", "ME", "MA", "NH", "RI", "VT"] })).data as { code: string }[];
  for (const c of ["BOS", "BDL", "PVD", "PWM", "HVN", "BTV", "MHT", "BGR"]) expect(rows.map((r) => r.code)).toContain(c);
});
test("each tier comes with a plain reason", async () => {
  const { rows } = (await runTool("score_airports", { codes: ["SNA", "SFO", "PWM", "MHT"] })).data as Rank;
  const reason = Object.fromEntries(rows.map((r) => [r.code, r.reason]));
  expect(reason.SNA).toMatch(/cannot add passengers/);
  expect(reason.SFO).toMatch(/750 ft/);
  expect(reason.MHT).toMatch(/not growing/);
  for (const r of rows) expect(r.reason.length).toBeGreaterThan(20);
});
type Payback = { tier: string; assumed: string[]; capexUsd: number; paybackYears: [number | null, number | null]; capacityPerGate: number; gates: number | null; enplanementsNow: number; series: unknown[] };
test("payback uses the figures given and reports the ones it assumed", async () => {
  const r = await runTool("estimate_payback", { code: "PWM", gates_added: 4, cost_per_gate_usd_millions: 20 });
  const d = r.data as Payback;
  expect(r.kind).toBe("payback");
  expect(d.capexUsd).toBe(80e6);
  expect(d.assumed).toEqual(["revenuePerPassengerUsd", "annualGrowthPct"]);
  expect(d.capacityPerGate).toBe(100_000); // a small hub: its mapped gates are not used, the planning figure applies
  expect(d.series).toHaveLength(41);
  expect(r.assumptions.join(" ")).toMatch(/Typical values were used for: revenuePerPassengerUsd, annualGrowthPct/);
});
test("at a hub, a new gate boards what the airport's own gates board, and at least the planning figure", async () => {
  const busy = (await runTool("estimate_payback", { code: "BNA" })).data as Payback;
  expect(busy.capacityPerGate).toBe(Math.round(busy.enplanementsNow / busy.gates!));
  expect(busy.capacityPerGate).toBeGreaterThan(200_000);
  const quiet = (await runTool("estimate_payback", { code: "MKE" })).data as Payback; // about 59,000 passengers a gate today
  expect(quiet.capacityPerGate).toBe(100_000);
});
test("hubs are explained by their gates, and a gate cap blocks", async () => {
  const { rows } = (await runTool("score_airports", { codes: ["AUS", "IAD", "DAL", "PWM"] })).data as Rank;
  const by = Object.fromEntries(rows.map((r) => [r.code, r]));
  expect(by.AUS.tier).toBe("candidate");
  expect(by.AUS.reason).toMatch(/gates boards about .* more than at most large hubs/);
  expect(by.IAD.tier).toBe("no_need");
  expect(by.IAD.reason).toMatch(/gates still have room/);
  expect(by.DAL.tier).toBe("blocked");
  expect(by.DAL.reason).toMatch(/20 gates.*cannot be added/);
  expect(by.PWM.reason).toMatch(/planes are \d+% full/); // a small hub keeps the load-factor rule
  expect(by.AUS.saturation).toEqual({ basis: "gates", met: true }); // the verdict the model is told to quote
  expect(by.IAD.saturation.met).toBe(false);
  expect(by.PWM.saturation.basis).toBe("load_factor");
});
test("payback at a capped airport never pays back, whatever the inputs", async () => {
  const d = (await runTool("estimate_payback", { code: "SNA", gates_added: 8, cost_per_gate_usd_millions: 1, revenue_per_passenger_usd: 200 })).data as Payback;
  expect(d.tier).toBe("blocked");
  expect(d.paybackYears).toEqual([null, null]);
});
test("payback rejects absurd inputs", async () => {
  await expect(runTool("estimate_payback", { code: "PWM", gates_added: 0 })).rejects.toThrow(/Invalid input/);
  await expect(runTool("estimate_payback", { code: "PWM", cost_per_gate_usd_millions: -5 })).rejects.toThrow(/Invalid input/);
});
