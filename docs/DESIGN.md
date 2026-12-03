# Airport Investment Intelligence Agent — design

## 1. Framing: congested is not the same as investable

The firm earns money from passengers, so a renovation pays off only where it unlocks traffic the airport cannot absorb today. The nature of the bottleneck therefore comes before any score:

- A **legal cap on passengers** (John Wayne / Santa Ana) blocks growth outright.
- **Slot controls and runway limits** (JFK, LaGuardia, San Francisco) cap flights, not passengers. Growth still comes from larger aircraft and commercial revenue.
- Only where neither applies does terminal capacity turn directly into more passengers.

The agent is built to say "congested, but a terminal will not fix it".

## 2. Architecture

One Next.js (TypeScript) application.

```
browser ── POST /api/chat ──> agent loop ──> Claude (chooses tools, explains)
   ^                             │
   │  text + structured          ├─> tools ──> lib/data    (1 live API with cache and fallback, preloaded JSON)
   └─ tool results (NDJSON) ─────┘         └─> lib/scoring (pure functions: no network, no model)
browser ── POST /api/score ──> score_airports directly (weight sliders, no model call)
```

- `lib/scoring` holds every formula and is unit-tested.
- `lib/agent/loop.ts` is a hand-written tool-use loop (about 50 lines) on the Anthropic SDK: ask Claude, validate each tool input with Zod, run it, send the results back, at most 8 rounds.
- Tool results are streamed to the page as structured data and rendered as tables. Figures on screen come from code, never from the model's prose.

## 3. Data

All sources are public and need no key. Only the first is called while a question is being answered.

| Source | When it is called | Used for |
|---|---|---|
| BTS T-100 airport summary, API `r495-tyji` | **Live at runtime**, by `get_airport_metrics` | Passengers, seats, load factor |
| Same API, three 12-month windows | At ingest | Traffic and growth for all airports |
| BTS NTAD Aviation Facilities, ArcGIS API | At ingest | State, land area |
| BTS T-100 Segment (download form) | At ingest | Departures by route, distance, carrier, passenger or cargo |
| BTS On-Time Performance (monthly files) | At ingest | Taxi-out, late departures, air-traffic delay |
| Hand-entered tables, one source link per entry | In the repository | Gates (8 airports); legal caps, slots, runway limit, curfew |

`scripts/ingest.ts` aggregates everything into four small JSON files. The live call has a 5-second timeout, a one-hour cache and a fallback to those files; each answer states which it used.

Scope: 397 US airports with at least 10,000 departing passengers a year. Hub size follows the FAA thresholds (1%, 0.25%, 0.05% of national enplanements).

## 4. Scoring methodology

**Step 1 — tier, a filter that is never averaged away.**

| Tier | Rule |
|---|---|
| Blocked | A legal cap on passengers |
| Limited by runways or slots | Slot-controlled, or a documented runway limit with at least "moderate" congestion |
| Candidate | Traffic growing (over 12 months or since 2019), a saturation sign, no hard limit |
| No clear need | Everything else |

Saturation sign: load factor of at least 80%, or more than 100,000 enplanements per gate a year, or more than 6.5 departures per gate a day.

**Step 2 — score, 0 to 100.** Weighted mean of three sub-scores, equal weights by default:

- Demand: passengers, growth since 2019, load factor.
- Saturation: gate use, taxi-out, late departures, air-traffic delay.
- Low risk: the inverse of the largest carrier's share of departures.

Each indicator is a percentile among **all US airports of the same hub size**, precomputed at ingest, so an airport scores the same alone or in a list. Gate indicators are scored against the benchmark, because gates are known for few airports. Missing indicators are dropped and reported, never guessed. The analyst can move the weights; the ranking is recomputed without the model.

**Other KPIs.**

- Congestion: "high" when two of the three delay measures are in the top quarter of the peer group, "moderate" for one.
- Long-haul share: departures beyond 4,000 km (Eurocontrol), also at 3,000 miles, with and without cargo. At Anchorage this moves the answer from 41% to 9.5%.
- Unmet demand: passengers turned away, estimated per route from load factors with Belobaba's spill model (demand variability 0.20 to 0.35), given as a range.
- Land pressure: passengers per acre in the top quarter of large and medium hubs raises a "tight site" alert, shown but not scored.

## 5. Where and how AI is used

| Step | Who does it |
|---|---|
| Understand the question, map names to airport codes, choose and combine tools | Claude |
| Fetch data, compute every figure, tier and rank | Code |
| Explain the result, the binding constraint and the limits | Claude, restricted to figures present in tool results |
| Re-rank when the analyst changes weights | Code only |

The four tools are shaped by capability (`list_airports`, `get_airport_metrics`, `get_route_breakdown`, `score_airports`), not by the four example questions, so the agent can combine them on questions it was not built around.

**Voice** uses the browser's Web Speech API for dictation and read-aloud. It needs no key and no extra service, which fits a one-day build; recognition quality depends on the browser.

## 6. Key trade-offs

- **Preloaded files and one live API.** Route-level and flight-level data exist only as downloads, so they are aggregated ahead of time. The cost is data as old as the last ingest; the period is shown in the app header.
- **Tiers before a score.** A weighted average would let strong demand hide a legal cap.
- **Capability-shaped tools.** More is left to the model and answers take more tool calls, in exchange for an agent that survives unplanned questions.
- **A hand-written loop, no framework.** About 15 more lines than the SDK's beta tool runner, and every step of the AI's involvement is readable.
- **Percentiles, not raw values.** Robust to outliers, but they hide absolute gaps.
- **A hand-entered gates table.** No public dataset has gate counts; Wikipedia-only figures were left out.

## 7. Evaluation

- `npm test`: 32 unit tests on scoring, tools, the data fallback and the access check.
- `npm run eval`: the real agent on ten questions, half outside the brief (follow-ups, open questions, an out-of-scope airport, a request the data cannot answer). Code checks that the expected tools were called and that every figure in the answer traces to a tool result; a second model call grades faithfulness and stated uncertainty. Current result: 10 of 10 pass. The judge's criticisms are in `evals/REPORT.md`, unedited.

## 8. Assumptions and limits

- The tier rules, the top-quarter cut-offs and the 80% load factor are conventions of this tool, not published standards. The runway rule was loosened from "high" to "moderate" congestion after San Francisco came out in the top quarter on taxi-out only.
- The gate benchmarks come from a planning-guide example and are low for large hubs.
- Delay data covers domestic flights of US reporting carriers only.
- Passenger figures are departing passengers.
- Unmet demand is an order of magnitude, in passengers; the brief asks for flights.
- Land area is the whole property, runways included.
- This is a screen, not a valuation: no construction cost, lease terms or fares.

## 9. Next steps

Gate counts for more airports; FAA traffic forecasts against capacity; unmet demand expressed in flights; a cost and payback model; a dedicated speech stack (for example Deepgram for recognition and ElevenLabs for synthesis) for a hands-free conversation.
