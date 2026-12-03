# Airport Investment Intelligence Agent — design

## 1. Framing: congested is not the same as investable

The firm earns money from passengers, so a renovation pays off only where it unlocks traffic the airport cannot absorb today. That makes the nature of the bottleneck the first question, before any score:

- A **legal cap on passengers** (John Wayne / Santa Ana) blocks growth outright. A new terminal adds no traffic.
- **Slot controls and runway limits** (JFK, LaGuardia, Washington National, San Francisco) cap flights, not passengers. Growth is still possible through larger aircraft and commercial revenue, which is why JFK and LaGuardia host the largest private terminal projects in the country.
- Only where neither applies does terminal capacity translate directly into more passengers.

The agent is built to say "congested, but a terminal will not fix it".

## 2. Architecture

One Next.js (TypeScript) application.

```
browser ── POST /api/chat ──> agent loop ──> Claude (tool choice, explanation)
   ^                             │
   │   text + structured         ├─> tools ──> lib/data  (2 live BTS APIs with cache and fallback, preloaded JSON)
   └── tool results (NDJSON) ────┘         └─> lib/scoring (pure functions, no network, no model)
browser ── POST /api/score ──> score_airports directly (weight sliders, no model call)
```

- `lib/scoring` holds every formula. It never touches the network or the model, so it is deterministic and unit-tested.
- `lib/agent/loop.ts` is a hand-written tool-use loop (about 50 lines) on the official Anthropic SDK: ask Claude, validate each requested tool input with Zod, run it, send all results back, repeat, at most 8 rounds.
- Each tool result is streamed to the page as structured data and rendered as a table. Figures on screen come from code, never from the model's prose.

## 3. Data

| Source | Access | Used for |
|---|---|---|
| BTS T-100 airport summary (`r495-tyji`) | Live API, no key | Departing passengers, seats, load factor, growth since 2019 |
| BTS NTAD Aviation Facilities | Live API, no key | State, land area |
| BTS T-100 Segment, all carriers | Preloaded, last 12 months | Departures by route, distance, carrier and passenger/cargo class |
| BTS Airline On-Time Performance | Preloaded, last 12 months | Taxi-out, departures 15+ minutes late, air-traffic (NAS) delay minutes |
| Hand-entered tables | In the repository, one source link per entry | Gate counts (8 airports); legal caps, slot controls, runway limit, curfew |

Scope: 397 US airports with at least 10,000 departing passengers a year. Hub size is computed from traffic with the FAA thresholds (1%, 0.25%, 0.05% of national enplanements).

Live calls have a 5-second timeout, a one-hour cache and a fallback to the preloaded snapshot; every answer says which of the three it used.

## 4. Scoring methodology

**Step 1 — tier (a filter, never averaged away).**

| Tier | Rule |
|---|---|
| Blocked | A legal cap on passengers |
| Constrained by airfield or slots | Slot-controlled, or a documented runway limit with congestion at least "moderate" |
| Candidate | Traffic growing (over 12 months or since 2019), a saturation sign, no hard limit |
| No clear need | Everything else |

Saturation sign: load factor ≥ 80%, or more than 100,000 enplanements per gate a year, or more than 6.5 departures per gate a day.

**Step 2 — score, 0 to 100.** Weighted mean of three sub-scores, equal weights by default:

- Demand: passengers, growth since 2019, load factor.
- Saturation: enplanements per gate, departures per gate per day, taxi-out, share of late departures, NAS delay per flight.
- Low risk: 100 minus the percentile of the largest carrier's share of departures.

Each indicator is a percentile among **all US airports of the same hub size**, precomputed at ingest. An airport therefore has the same score whether it is queried alone or in a list. Gate indicators are scored against the benchmark instead, because gates are known for few airports. Missing indicators are dropped and reported, never guessed. Each result also shows the score under two alternative weightings, and the interface lets the analyst move the weights.

**Other KPIs.**

- Congestion level: "high" when at least two of the three delay measures are in the top quarter of the peer group, "moderate" for one.
- Long-haul share: share of departures beyond 4,000 km (Eurocontrol's definition), also given at 3,000 miles, with and without cargo. At Anchorage the answer moves from 41% to 9.5% depending on cargo alone.
- Unmet demand: passengers turned away, estimated per route from the load factor with Belobaba's spill model for demand variability k = 0.20 to 0.35, summed to a range. An indicative revenue range uses about $19 to $20 of volume-driven airport revenue per passenger.
- Land pressure: passengers per acre in the top quarter of large and medium hubs raises a "tight site" alert. It is displayed, not scored. (Measured against all airports, the cut-off was so low that every large hub was flagged, Denver included.)

## 5. Where and how AI is used

| Step | Who does it |
|---|---|
| Understand the question, map names to airport codes, choose and combine tools | Claude |
| Fetch data, compute every figure, tier and rank | Code |
| Explain the result, state the binding constraint, definitions and limits | Claude, restricted by the system prompt to figures present in tool results |
| Re-rank when the analyst changes weights | Code only (`/api/score`) |

The four tools are shaped by capability (`list_airports`, `get_airport_metrics`, `get_route_breakdown`, `score_airports`), not by the four example questions, so the agent composes them for questions it was not built around.

## 6. Key trade-offs

- **Preloaded files next to live APIs.** Route-level and flight-level data have no public API, only downloads. They are aggregated once by `scripts/ingest.ts`; airport traffic and facilities are called live. The price is data that is as old as the last ingest, shown in the header of the app.
- **Tiers before a score.** A weighted average would let strong demand hide a legal cap. FAA capacity studies also classify by thresholds.
- **Capability-shaped tools.** More reasoning is left to the model and answers take more tool calls, in exchange for an agent that does not break on the first unplanned question.
- **A hand-written loop instead of a framework.** About 15 more lines than the SDK's beta tool runner, no extra dependency, and every step of the AI's involvement is readable.
- **Percentiles instead of raw values.** Robust to outliers and comparable across indicators, but they hide absolute gaps.
- **A hand-entered gates table.** No public dataset has gate counts. Eight airports were confirmed against airport or agency documents; Wikipedia-only figures were left out.

## 7. Evaluation

`npm test`: 31 unit tests on scoring, tools, the data fallback and the access check.

`npm run eval`: the real agent on ten questions, half of them outside the brief (two follow-ups, two open questions, one out-of-scope airport, one request the data cannot answer). Code checks: the expected tools were called and every figure in the answer can be traced to a tool result. A second model call grades faithfulness and stated uncertainty. Current result: 10 of 10 pass the code checks; the judge's scores and criticisms are in `evals/REPORT.md` unedited, including the places where the agent added outside knowledge.

## 8. Assumptions and limits

- The tier rules, the top-quarter cut-offs and the 80% load factor are conventions of this tool, not published standards. The runway rule was loosened from "high" to "moderate" congestion after San Francisco, whose runway limit is well documented, came out in the top quarter on taxi-out only.
- The gate benchmarks come from a planning-guide worked example and are low for large hubs (San Francisco is at about 250,000 enplanements per gate).
- Delay data covers domestic flights of US reporting carriers only.
- Passenger figures are departing passengers; Santa Ana's cap is defined on total annual passengers, so headroom under the cap is not computed.
- The spill model is applied to monthly averages and was not designed to be inverted: unmet demand is an order of magnitude. The brief asks for unmet *flight* demand; the tool estimates passengers and says so.
- Land area is the whole property, runways included.
- This is a screen, not a valuation: no construction cost, airline lease terms, fares or catchment demographics.

## 9. Next steps

Gate counts for more airports; FAA traffic forecasts to compare future demand with capacity; fares and connecting share to refine revenue per passenger; reading airport layout plans to judge buildable land; hourly schedule against runway capacity to estimate unmet flights.
