// The agent's five data tools, plus ask_user. Each one fetches data and calls pure scoring code; the model never computes a number.
import { z } from "zod";
import { latestTraffic } from "../data/live";
import { distributions, getAirport, getRoutes, listAirports, meta } from "../data/store";
import { estimatePayback, HORIZON_YEARS, TYPICAL } from "../scoring/payback";
import { breakdownRoutes, longHaulShare } from "../scoring/routes";
import { congestionLevel, DEFAULT_WEIGHTS, indicatorPercentile, indicatorValue, landAlert, saturationSign, scoreAirport, THRESHOLDS, tierOf, unmetDemand } from "../scoring/score";
import type { AirportMetrics, Tier, ToolResult } from "../scoring/types";

const SOURCES = {
  traffic: "BTS T-100 airport summary (data.bts.gov, dataset r495-tyji)",
  routes: "BTS T-100 Segment, all carriers (transtats.bts.gov)",
  delays: "BTS Airline On-Time Performance, reporting carriers (transtats.bts.gov)",
  facilities: "BTS NTAD Aviation Facilities (state, acreage)",
  manual: "Hand-entered regulatory constraints, each with its own source link",
  gates: "Gate counts: OpenStreetMap, queried through the QLever SPARQL API (© OpenStreetMap contributors, ODbL, openstreetmap.org/copyright) for large and medium hubs; published figures for small hubs, listed with their source links in data/published-gates.json",
};

const code = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3}$/, "Use the 3-letter airport code, e.g. SFO");
const hub = z.enum(["large", "medium", "small", "nonhub"]);

function known(codes: string[]): AirportMetrics[] {
  const unknown = codes.filter((c) => !getAirport(c));
  if (unknown.length) throw new Error(`Unknown or out-of-scope airport code(s): ${unknown.join(", ")}. Scope is US commercial airports with at least 10,000 annual enplanements; use list_airports to find codes.`);
  return codes.map((c) => getAirport(c)!);
}

/**
 * The airports with their latest 12 months of traffic from the live BTS API, where it answers in full.
 * Every tool that reports or judges traffic goes through here, so the figures of one answer normally share one source (a slow API call falls back to the preloaded file).
 */
async function resolve(codes: string[]) {
  const airports = known(codes);
  const live = await Promise.all(airports.map((a) => latestTraffic(a.code)));
  const origins = new Set<string>();
  let latestMonth = "";
  const rows = airports.map((a, k) => {
    const months = live[k].value;
    if (!months || months.length !== 12) { origins.add("snapshot"); return a; }
    const sum = (f: "total_departures" | "total_passengers" | "total_seats") => months.reduce((s, r) => s + (+r[f] || 0), 0);
    origins.add(live[k].origin);
    if (months[0].reporting_month > latestMonth) latestMonth = months[0].reporting_month;
    return { ...a, passengers12m: sum("total_passengers"), departures12m: sum("total_departures"), loadFactor: sum("total_seats") ? sum("total_passengers") / sum("total_seats") : a.loadFactor };
  });
  return {
    airports: rows,
    sourceNote: `Traffic source for this answer: ${[...origins].join(" and ")} (live = BTS API just now, cache = BTS API within the last hour, snapshot = preloaded file). Growth and unmet demand come from the preloaded files.`,
    trafficAsOf: latestMonth ? `through ${latestMonth.slice(0, 7)}` : meta.traffic_window,
  };
}

const TIER_LABEL: Record<Tier, string> = {
  candidate: "Candidate: growing, showing saturation, no hard limit",
  airfield_or_slots: "Constrained by airfield or slots: flights are capped; growth comes from larger aircraft and commercial revenue",
  no_need: "No clear need: traffic is not growing or capacity is available",
  blocked: "Blocked: a legal cap on passengers or on gates means a new terminal cannot add traffic",
};
/** One plain sentence saying why an airport landed in its tier. Built from the same facts the tier rule uses. */
function tierReason(a: AirportMetrics, tier: Tier): string {
  const full = `${Math.round(a.loadFactor * 100)}%`;
  const signed = (x: number, digits = 0) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(digits)}%`;
  const since2019 = a.growthVs2019 === null ? "no 2019 baseline" : `${signed(a.growthVs2019)} since 2019`;
  // The rule accepts growth since 2019 or over 12 months: quote the one that made the airport count as growing.
  const growth = (a.growthVs2019 ?? 0) > 0 ? since2019 : `${signed(a.growth12m ?? 0, 1)} over 12 months`;
  const note = (...types: string[]) => a.constraints.find((c) => types.includes(c.type))?.note ?? "";
  // The same measure the tier rule used: gate use where gates are counted, how full the planes are elsewhere.
  const perGate = indicatorValue(a, "paxPerGate"), p = indicatorPercentile(a, "paxPerGate", distributions);
  const byGates = perGate !== null && p !== null;
  const gateUse = byGates ? `each of its ${a.gates} gates boards about ${Math.round(perGate / 1000)},000 passengers a year` : "";
  // OpenStreetMap counts are usually within 10% of the published figure, sometimes 25% off: say so when that could change the tier.
  const peers = distributions[a.hub].paxPerGate ?? [], cutOff = peers[Math.floor(peers.length / 2)]; // the lowest gate use that passes the rule
  const close = byGates && cutOff && Math.abs(perGate / cutOff - 1) <= 0.15 ? " This is within 15% of the cut-off: an error in the gate count could change it." : "";
  switch (tier) {
    case "blocked": return a.constraints.some((c) => c.type === "gate_cap") ? `${note("gate_cap")} New gates cannot be added.` : `${note("passenger_cap")} A new terminal cannot add passengers.`;
    case "airfield_or_slots": return `${note("slots", "runway")} While this limit applies, growth comes from larger aircraft and commercial revenue, not from more flights.`;
    case "candidate": return byGates
      ? `Traffic is growing (${growth}), ${gateUse}, more than at most ${a.hub} hubs, and no legal, slot or runway limit is recorded.${close}`
      : `Traffic is growing (${growth}), planes are ${full} full, and no legal, slot or runway limit is recorded.`;
    case "no_need": return (a.growth12m ?? 0) > 0 || (a.growthVs2019 ?? 0) > 0
      ? byGates ? `Its gates still have room: ${gateUse}, no more than at most ${a.hub} hubs.${close}` : `No sign of saturation: planes are ${full} full, under the ${THRESHOLDS.loadFactor * 100}% mark.`
      : `Traffic is not growing (${since2019}).`;
  }
}

const TIER_ORDER: Tier[] = ["candidate", "airfield_or_slots", "no_need", "blocked"];

const listAirportsTool = {
  name: "list_airports",
  description: "Find US commercial airports by state, FAA hub size or minimum traffic. Returns code, name, state, hub size, departing passengers over the last 12 months, growth since 2019 and load factor. Use it to turn a region (for example New England = CT, ME, MA, NH, RI, VT) or a category into airport codes.",
  schema: z.object({
    states: z.array(z.string().trim().toUpperCase().length(2)).optional().describe("Two-letter US state codes"),
    hub_sizes: z.array(hub).optional().describe("FAA hub size, computed from share of national enplanements"),
    min_passengers: z.number().nonnegative().optional().describe("Minimum departing passengers over the last 12 months"),
  }),
  async run(i: { states?: string[]; hub_sizes?: z.infer<typeof hub>[]; min_passengers?: number }): Promise<ToolResult> {
    const rows = listAirports({ states: i.states, hubSizes: i.hub_sizes, minPassengers: i.min_passengers });
    return {
      kind: "airport_list",
      data: rows.slice(0, 80).map((a) => ({ code: a.code, name: a.name, state: a.state, hub: a.hub, passengers12m: a.passengers12m, growthVs2019: a.growthVs2019, loadFactor: a.loadFactor })),
      assumptions: [
        `Scope: US airports with at least 10,000 departing passengers a year (${meta.airports} airports).`,
        "Hub size is computed from BTS traffic with the FAA thresholds (1%, 0.25%, 0.05% of national enplanements); it can differ slightly from the FAA's official list.",
        "Passengers are departing passengers (enplanements), not total passengers.",
        ...(rows.length > 80 ? [`Showing the 80 largest of ${rows.length} matches.`] : []),
      ],
      data_as_of: meta.traffic_window, sources: [SOURCES.traffic, SOURCES.facilities],
    };
  },
};

const metricsTool = {
  name: "get_airport_metrics",
  description: "Raw indicators for one to ten airports, side by side: traffic, growth, load factor, the three delay measures with their percentile among airports of the same size, a congestion level, gate count and passengers boarded per gate, land area and legal or physical constraints. Use it for any comparison or to explain why an airport is constrained.",
  schema: z.object({ codes: z.array(code).min(1).max(10) }),
  async run(i: { codes: string[] }): Promise<ToolResult> {
    const { airports, sourceNote, trafficAsOf } = await resolve(i.codes);
    const data = airports.map((m) => {
      const pct = (ind: "taxiOutMin" | "depDelayedShare" | "nasDelayMinPerFlight" | "loadFactor" | "paxPerAcre" | "paxPerGate") => {
        const p = indicatorPercentile(m, ind, distributions);
        return p === null ? null : Math.round(p);
      };
      return {
        ...m,
        congestion: congestionLevel(m, distributions),
        percentiles: { taxiOutMin: pct("taxiOutMin"), depDelayedShare: pct("depDelayedShare"), nasDelayMinPerFlight: pct("nasDelayMinPerFlight"), loadFactor: pct("loadFactor"), paxPerAcre: pct("paxPerAcre"), paxPerGate: pct("paxPerGate") },
        passengersPerAcre: indicatorValue(m, "paxPerAcre"), landAlert: landAlert(m, distributions), passengersPerGate: indicatorValue(m, "paxPerGate"),
      };
    });
    return {
      kind: "metrics", data,
      assumptions: [
        sourceNote,
        "Passengers are departing passengers (enplanements), not total passengers.",
        "Percentiles compare each airport with all US airports of the same hub size, not with the other airports in this answer.",
        `Congestion is "high" when at least two of the three delay measures are in the top quarter of the peer group, "moderate" for one. This rule is a convention, not a published standard.`,
        "Delays cover domestic flights of US reporting carriers only; international and cargo flights are not in the on-time data.",
        "At large and medium hubs, gates are those mapped in OpenStreetMap inside the airport boundary; at small hubs they are published figures (airport sites, Wikipedia, press). The OpenStreetMap count is usually within 10% of the airport's published figure; the largest gaps found were about 25% (a closed concourse still mapped, remote stands counted, recent gates not yet mapped).",
        "Land area is the whole airport property, runways included, so passengers per acre is a coarse signal. Its percentile is measured against the large and medium hubs, whatever the airport's own size.",
      ],
      data_as_of: `traffic ${trafficAsOf}; delays ${meta.delays_window}; gates as mapped on ${meta.gates_as_of}`,
      sources: [SOURCES.traffic, SOURCES.delays, SOURCES.facilities, SOURCES.gates, SOURCES.manual],
    };
  },
};

const routesTool = {
  name: "get_route_breakdown",
  description: "Break down an airport's departures over the last 12 months by distance band, destination or carrier, with load factors. With group_by=distance_band it also returns the long-haul share at two thresholds (4,000 km and 3,000 miles), with and without cargo flights. Use it for long-haul or international share, dominant carrier, or which routes are full.",
  schema: z.object({
    code, group_by: z.enum(["distance_band", "destination", "carrier"]),
    include_cargo: z.boolean().describe("true counts all-cargo flights too; false keeps passenger services only"),
    top: z.number().int().min(1).max(50).optional().describe("Rows to return, default 15"),
  }),
  async run(i: { code: string; group_by: "distance_band" | "destination" | "carrier"; include_cargo: boolean; top?: number }): Promise<ToolResult> {
    const [a] = known([i.code]); // routes come from the preloaded file only: no live traffic to mix in
    const rows = getRoutes(a.code);
    const groups = breakdownRoutes(rows, i.group_by, i.include_cargo);
    const intl = (cargo: boolean) => {
      const s = cargo ? rows : rows.filter((r) => r.passengerService), t = s.reduce((x, r) => x + r.departures, 0);
      return t ? s.filter((r) => r.destCountry !== "US").reduce((x, r) => x + r.departures, 0) / t : null;
    };
    return {
      kind: "route_breakdown",
      data: {
        code: a.code, name: a.name, group_by: i.group_by, include_cargo: i.include_cargo,
        total_departures: groups.reduce((s, g) => s + g.departures, 0),
        groups: groups.slice(0, i.top ?? 15), groups_total: groups.length,
        long_haul_share: {
          over_4000_km: { all_flights: longHaulShare(rows, 2485, true), passenger_only: longHaulShare(rows, 2485, false) },
          over_3000_miles: { all_flights: longHaulShare(rows, 3000, true), passenger_only: longHaulShare(rows, 3000, false) },
        },
        international_share: { all_flights: intl(true), passenger_only: intl(false) },
      },
      assumptions: [
        "Long-haul has no single definition. Default: more than 4,000 km (2,485 miles), Eurocontrol's definition; 3,000 miles is shown as the stricter alternative.",
        "Shares are shares of departures performed, not of passengers or seats.",
        "Passenger services are T-100 classes F and L; all-cargo flights are classes G and P.",
        "Distance is the great-circle distance between airports reported by BTS.",
      ],
      data_as_of: meta.routes_window, sources: [SOURCES.routes],
    };
  },
};

const weights = z.object({ demand: z.number().min(0).max(10), saturation: z.number().min(0).max(10), risk: z.number().min(0).max(10) });

const scoreTool = {
  name: "score_airports",
  description: "Apply the deterministic investment screen to up to 70 airports, enough for every large and medium hub in one call (traffic read live from the BTS API): a tier (candidate, constrained by airfield or slots, no clear need, blocked by a legal cap on passengers or on gates), a 0-100 score, the score under two alternative weightings, an order-of-magnitude range of unmet demand (in passengers a year and as equivalent flights a year and a day), and a land-pressure alert. Each row carries 'saturation': whether the airport passes the saturation sign and on which measure (gates or load_factor); quote that verdict rather than judging the figures yourself. An airport's tier and score do not depend on which other airports are in the list. Use it for any ranking or 'is X a good candidate' question.",
  schema: z.object({ codes: z.array(code).min(1).max(70), weights: weights.optional().describe("Relative weights of demand, saturation and low risk (no dominant carrier, uncongested airfield). Default: equal.") }),
  async run(i: { codes: string[]; weights?: z.infer<typeof weights> }): Promise<ToolResult> {
    const w = i.weights ?? DEFAULT_WEIGHTS;
    const { airports, sourceNote, trafficAsOf } = await resolve([...new Set(i.codes)]);
    const rows = airports.map((a) => {
      const s = scoreAirport(a, distributions, w), tier = tierOf(a, distributions);
      return {
        code: a.code, name: a.name, state: a.state, hub: a.hub, tier, tierLabel: TIER_LABEL[tier], reason: tierReason(a, tier),
        score: s.score, altScores: { demandHeavy: s.altScores[0], saturationHeavy: s.altScores[1] }, subScores: s.subScores, missing: s.missing,
        congestion: congestionLevel(a, distributions), landAlert: landAlert(a, distributions),
        unmetDemand: unmetDemand(getRoutes(a.code)), constraints: a.constraints,
        passengers12m: a.passengers12m, growthVs2019: a.growthVs2019, loadFactor: a.loadFactor, gates: a.gates, passengersPerGate: indicatorValue(a, "paxPerGate"),
        saturation: saturationSign(a, distributions), // the rule's own verdict, so that the model reads it instead of judging the figures
      };
    }).sort((x, y) => TIER_ORDER.indexOf(x.tier) - TIER_ORDER.indexOf(y.tier) || y.score - x.score);
    return {
      kind: "ranking", data: { weights: w, rows },
      assumptions: [
        "Tiers come first and are not averaged away: a legal cap on passengers or on gates makes an airport 'blocked' whatever its score.",
        "Legal, slot and runway limits are entered by hand for a few airports, each with its source. An airport with none recorded may still have one.",
        sourceNote,
        `Saturation sign for hubs: each gate boards more passengers a year than at half of the hubs of the same size (gate counts from OpenStreetMap for large and medium hubs, from published figures for small hubs). For non-hub airports and for a hub with no count: load factor of at least ${THRESHOLDS.loadFactor * 100}%. Both thresholds are conventions of this tool, not published standards.`,
        "Score: weighted mean of demand (traffic, growth since 2019), saturation (gate use at hubs, load factor elsewhere, and passengers turned away) and low risk (no dominant carrier, uncongested airfield). Between a gate count 10% too low and 10% too high, a hub's score moves by about 3 points, 7 at most. Each indicator is a percentile among US airports of the same hub size, except traffic and passengers turned away, ranked nationwide so that a large upside counts for more.",
        "Airfield delays (taxi-out, air-traffic delay) lower the score: they mean runways or airspace bind before the terminal does.",
        "Indicators listed under 'missing' were left out of the score, not guessed.",
        `Unmet demand is an order of magnitude from route load factors (spill model, demand variability ${THRESHOLDS.spillK[0]} to ${THRESHOLDS.spillK[1]}) on 12-month route averages, which smooth out seasonal and peak-hour spikes; revenue uses about $${THRESHOLDS.revenuePerPassengerUsd[0]}-${THRESHOLDS.revenuePerPassengerUsd[1]} per passenger of volume-driven airport revenue.`,
        "Unmet flights are the same estimate converted at each route's average passengers per flight. They are an equivalent, not a forecast: airlines can also meet the demand with larger aircraft, and at slot- or runway-limited airports those flights cannot be added at all.",
        "Not modelled: construction cost, airline lease terms, fares, catchment demographics. This is a screen, not a valuation.",
      ],
      data_as_of: `traffic ${trafficAsOf}; routes ${meta.routes_window}; delays ${meta.delays_window}; gates as mapped on ${meta.gates_as_of}`,
      sources: [SOURCES.traffic, SOURCES.routes, SOURCES.delays, SOURCES.facilities, SOURCES.gates, SOURCES.manual],
    };
  },
};

const TIER_CAVEAT: Record<Tier, string> = {
  candidate: "The screen rates this airport a candidate, so the assumption that growth needs new gates is reasonable here.",
  no_need: "The screen sees no clear need at this airport: existing gates may absorb the growth, so read this result as a ceiling.",
  airfield_or_slots: "Flights are capped at this airport: these passengers can only come from larger aircraft on existing flights, so read this result as a ceiling.",
  blocked: "A legal cap applies (see the reason above): the project cannot add passengers, so it cannot pay back on traffic.",
};

const paybackTool = {
  name: "estimate_payback",
  description: "Simple payback screen for adding gates at one airport: project cost, passengers gained year by year, and the year the cost is earned back, as a low-high range over 40 years. It needs three figures only the investor knows: gates added, cost per gate, and revenue kept per additional passenger. Any figure left out is replaced by a typical value and reported as assumed. Not a valuation: no operating cost, financing or construction period.",
  schema: z.object({
    code,
    gates_added: z.number().int().min(1).max(100).optional().describe("Gates the project adds"),
    cost_per_gate_usd_millions: z.number().min(1).max(1000).optional().describe("Build cost per gate, in millions of US dollars"),
    revenue_per_passenger_usd: z.number().min(0.5).max(200).optional().describe("Revenue the investor keeps per additional departing passenger, in US dollars"),
    annual_growth_pct: z.number().min(0).max(15).optional().describe("Assumed yearly growth of passenger demand, in percent. Leave out unless the user gives one."),
  }),
  async run(i: { code: string; gates_added?: number; cost_per_gate_usd_millions?: number; revenue_per_passenger_usd?: number; annual_growth_pct?: number }): Promise<ToolResult> {
    const { airports: [a], sourceNote, trafficAsOf } = await resolve([i.code]);
    const tier = tierOf(a, distributions);
    const unmet = unmetDemand(getRoutes(a.code));
    const inputs = {
      gatesAdded: i.gates_added ?? TYPICAL.gatesAdded,
      costPerGateUsd: i.cost_per_gate_usd_millions !== undefined ? i.cost_per_gate_usd_millions * 1e6 : TYPICAL.costPerGateUsd,
      revenuePerPassengerUsd: i.revenue_per_passenger_usd ?? TYPICAL.revenuePerPassengerUsd,
      annualGrowthPct: i.annual_growth_pct ?? TYPICAL.annualGrowthPct,
    };
    const assumed = [
      ...(i.gates_added === undefined ? ["gatesAdded"] : []), ...(i.cost_per_gate_usd_millions === undefined ? ["costPerGateUsd"] : []),
      ...(i.revenue_per_passenger_usd === undefined ? ["revenuePerPassengerUsd"] : []), ...(i.annual_growth_pct === undefined ? ["annualGrowthPct"] : []),
    ];
    // A new gate is assumed to board what this airport's gates board today, and at least the planning-guide figure.
    const perGate = indicatorValue(a, "paxPerGate");
    const capacityPerGate = Math.max(THRESHOLDS.enplanementsPerGate, Math.round(perGate ?? 0));
    const result = estimatePayback({ tier, enplanementsNow: a.passengers12m, unmetNow: [unmet.passengers[0], unmet.passengers[1]], capacityPerGate, ...inputs });
    return {
      kind: "payback",
      data: {
        code: a.code, name: a.name, tier, reason: tierReason(a, tier), caveat: TIER_CAVEAT[tier],
        inputs, assumed, capacityPerGate, gates: a.gates, saturation: saturationSign(a, distributions), horizonYears: HORIZON_YEARS,
        enplanementsNow: a.passengers12m, unmetNow: unmet.passengers, ...result,
      },
      assumptions: [
        sourceNote,
        "Simple payback: the first year in which the cumulative revenue from passengers gained covers the build cost. Operating costs, financing, the construction period and ramp-up are left out, so a real payback comes later.",
        "Passengers gained in a year are those turned away today plus the growth in demand since, up to what the new gates can board. This assumes the existing terminal is full, so that all growth needs the new gates.",
        capacityPerGate > THRESHOLDS.enplanementsPerGate
          ? `A new gate is assumed to board ${capacityPerGate.toLocaleString("en-US")} passengers a year: what each of this airport's ${a.gates} gates boards today (gate count from OpenStreetMap).`
          : `A new gate is assumed to board ${capacityPerGate.toLocaleString("en-US")} passengers a year, a planning-guide figure used where gates are not counted and wherever the airport's own gates board fewer.`,
        assumed.length
          ? `Typical values were used for: ${assumed.join(", ")}. They are indicative, not quotes: cost per gate from public project announcements (about $20M to $130M), about $20 of volume-driven airport revenue per passenger, growth from FAA forecasts for large hubs.`
          : "Every input was given by the user; no typical value was used.",
        TIER_CAVEAT[tier],
        `The range comes from the low and high estimates of passengers turned away today. "Not within ${HORIZON_YEARS} years" means the cost is not earned back inside a typical concession term.`,
      ],
      data_as_of: `traffic ${trafficAsOf}; routes ${meta.routes_window}`,
      sources: [SOURCES.traffic, SOURCES.routes, SOURCES.gates, SOURCES.manual, "Typical values: public project announcements, FAA airport financial reports, FAA Terminal Area Forecast"],
    };
  },
};

/** Not a data tool: the agent uses it to ask the user for a figure only they know. The loop shows the question and stops. */
export const ASK_USER = {
  name: "ask_user",
  description: "Ask the user for figures only they know, for example the cost per gate of their project. Put every missing figure in one call, one entry per figure, in the order to ask them: the interface shows the questions one at a time and sends all the answers back together as the user's next message. Call it alone, never together with another tool, then stop. Do not add a skip option: the interface offers 'use typical values' itself.",
  schema: z.object({
    questions: z.array(z.object({
      question: z.string().min(5).max(200),
      options: z.array(z.string().min(1).max(60)).min(2).max(4).describe("Short answers to click, phrased as the user would say them, for example '8 gates'"),
    })).min(1).max(4),
  }),
};

const TOOLS = [listAirportsTool, metricsTool, routesTool, scoreTool, paybackTool];

/** Tool definitions in the shape the Claude Messages API expects. */
export const toolDefinitions = [...TOOLS, ASK_USER].map((t) => ({ name: t.name, description: t.description, input_schema: z.toJSONSchema(t.schema) as { type: "object"; [k: string]: unknown } }));

/** Validates the model's input against the tool schema, then runs the tool. Throws a readable Error on bad input. */
export async function runTool(name: string, rawInput: unknown): Promise<ToolResult> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`Unknown tool ${name}`);
  const parsed = tool.schema.safeParse(rawInput);
  if (!parsed.success) throw new Error(`Invalid input for ${name}: ${z.prettifyError(parsed.error)}`);
  return (tool.run as (i: unknown) => Promise<ToolResult>)(parsed.data);
}
