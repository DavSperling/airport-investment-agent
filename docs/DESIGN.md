# Airport Investment Intelligence Agent — design

## 1. Framing: congested is not the same as investable

A renovation pays off only where it unlocks traffic the airport cannot absorb today, so the nature of the bottleneck comes before any score:

- A **legal cap on passengers** (John Wayne / Santa Ana) blocks growth outright.
- **Slot controls and runway limits** (JFK, LaGuardia, San Francisco) cap flights, not passengers: growth comes from larger aircraft and commercial revenue.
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

## 3. Data

All sources are public and keyless. Only the first is called while a question is being answered.

| Source | When it is called | Used for |
|---|---|---|
| BTS T-100 airport summary, API `r495-tyji` | **Live at runtime**, by `get_airport_metrics`, `score_airports` and `estimate_payback` | Passengers, seats, load factor |
| Same API, three 12-month windows | At ingest | Traffic and growth for all airports |
| BTS NTAD Aviation Facilities, ArcGIS API | At ingest | State, land area |
| BTS T-100 Segment (download form) | At ingest | Departures by route, distance, carrier, passenger or cargo |
| BTS On-Time Performance (monthly files) | At ingest | Taxi-out, late departures, air-traffic delay |
| OpenStreetMap, QLever SPARQL API | At ingest | Gates mapped at each airport |
| Hand-entered tables, one source link per entry | In the repository | Legal caps, slots, runway limit, curfew |

`scripts/ingest.ts` aggregates everything into four small JSON files. Every tool that reports or judges traffic (metrics, ranking, payback) reads its traffic the same way, so the figures of one answer normally share one source. The live call has a 5-second timeout, a one-hour cache and a fallback to those files; when the API is slow, part of an answer can fall back to the files, and each result states which it used. Scope: 397 US airports with at least 10,000 departing passengers a year, sized with the FAA hub thresholds.

## 4. Scoring methodology

**Step 1 — tier, a filter that is never averaged away.**

| Tier | Rule |
|---|---|
| Blocked | A legal cap on passengers |
| Limited by runways or slots | Slot-controlled, or a documented runway limit with at least "moderate" congestion |
| Candidate | Traffic growing (over 12 months or since 2019), a saturation sign, no hard limit |
| No clear need | Everything else |

Saturation sign: for the 66 large and medium hubs, which carry 88% of US passengers, each gate boards at least as many passengers a year as the median hub of the same size. Gates are counted in OpenStreetMap (65 of the 66 hubs; on 16 airports checked against published figures, 13 were within 10%). Nashville and Austin, where each gate boards over 250,000 passengers a year, come out as candidates; Washington Dulles, at 105,000, does not. For smaller airports, where too few gates are mapped, the sign is a load factor of at least 80%.

**Step 2 — score, 0 to 100.** Weighted mean of three sub-scores, equal weights by default:

- Demand: passengers, growth since 2019.
- Saturation, meaning passenger pressure a terminal can relieve: load factor, passengers turned away (unmet demand, below).
- Low risk: the inverse of the largest carrier's share of departures, of taxi-out time and of air-traffic delay. Airfield delays count against an airport: they mean runways or airspace bind before the terminal does, which is the framing of section 1. Late departures are left out of the score, since most of their causes are the airlines' own.

Each indicator is a percentile among **all US airports of the same hub size**, so an airport scores the same alone or in a list. The exceptions are traffic and passengers turned away, ranked nationwide: the investor's upside is an absolute number of passengers, and a peer ranking would let a small airport outscore a large one with fifty times its traffic. Fast growth still counts: in New England, Bangor (+52% since 2019) scores 65.8, close to Boston's 66.1, and the unmet demand shown beside each score gives the difference in scale. Missing indicators are dropped and reported, never guessed. The analyst can move the weights; the ranking is recomputed without the model.

**Other KPIs.**

- Congestion: "high" when two of the three delay measures are in the top quarter of the peer group, "moderate" for one.
- Long-haul share: departures beyond 4,000 km (Eurocontrol), also at 3,000 miles, with and without cargo. At Anchorage this moves the answer from 41% to 9.5%.
- Unmet demand: passengers turned away, estimated per route from load factors with Belobaba's spill model, given as a range and as equivalent flights (each route converted at its own passengers per flight).
- Land pressure: passengers per acre in the top quarter of large and medium hubs raises a "tight site" alert, shown but not scored.

**Payback.** Profitability needs figures only the investor knows, so the agent asks for them (gates added, cost per gate, revenue kept per additional passenger), one question at a time with typical values to click, and never picks them silently. Code then computes a simple payback over 40 years: passengers gained each year are those turned away today plus demand growth since, capped by what the new gates can board (what each of the airport's own gates boards today, and at least the planning-guide figure of 100,000 a year); payback is the first year cumulative revenue covers the build cost. The tier still comes first: under a legal passenger cap the answer is "never", whatever the inputs.

## 5. Where and how AI is used

| Step | Who does it |
|---|---|
| Understand the question, map names to airport codes, choose and combine tools | Claude |
| Fetch data, compute every figure, tier and rank | Code |
| Explain the result, the binding constraint and the limits | Claude, restricted to figures present in tool results |
| Ask the analyst for a missing project figure | Claude decides when; the question and its answers are a tool call, validated like any other |
| Re-rank when the analyst changes weights | Code only |

The five data tools are shaped by capability, not by the four example questions, so the agent can combine them on questions it was not built around.

**Voice** uses the browser's Web Speech API for dictation and read-aloud: no key and no extra service, which fits a one-day build. Recognition quality depends on the browser.

## 6. Key trade-offs

- **Preloaded files and one live API.** Route and flight data exist only as downloads, so they are aggregated ahead of time and no answer waits on a large download; traffic is refreshed live from the BTS API. The note under the message box shows the period covered.
- **Tiers before a score.** A weighted average would let strong demand hide a legal cap. The tier settles whether a terminal can add passengers at all; the score then ranks airports inside a tier.
- **Gate counts from open data, where they are reliable.** No official dataset counts gates, so they come from OpenStreetMap, which maps them for 65 of the 66 large and medium hubs. Those hubs are judged on how much each gate boards, a direct measure of the terminal. Smaller airports, where the map is patchier, keep the load-factor rule.
- **Follow-ups stay grounded in code.** The browser sends back the text of the conversation, and the agent calls its tools again for anything new, so new figures come from code, not from the model's memory. This costs a few seconds per follow-up.
- **Capability-shaped tools.** More tool calls per answer, in exchange for an agent that survives unplanned questions.
- **A hand-written loop, no framework.** About 15 more lines than the SDK's beta tool runner, and every step of the AI's involvement is readable.

## 7. Evaluation

- `npm test`: unit tests on scoring, payback, tools, the data fallback and the access check.
- `npm run eval`: the real agent on twelve questions, most outside the brief, including one that checks it asks for project figures before assuming them. Code checks that the expected tools were called and that every figure in the answer traces to a tool result; a second model call grades faithfulness and stated uncertainty. Current result: 12 of 12 pass; the judge's criticisms are in `evals/REPORT.md`, unedited.

## 8. Scope and assumptions

Every result carries its own assumptions, data period and sources in the interface. The main ones:

- **A screen, upstream of a valuation.** It tells the analyst where to look first and why. Lease terms, fares and rate of return belong to the study that follows.
- **Explicit rules.** The tier rules, top-quarter cut-offs and 80% load factor are conventions of this tool, stated in every result and set in one place in the code, so they are easy to challenge and change.
- **Sourced constraints.** Legal, slot and runway limits come from a table of eight airports, one source link per entry, built to be extended.
- **Saturation** is read from gate use at large and medium hubs and from load factor elsewhere. Gate counts are those mapped in OpenStreetMap; they can include remote stands or miss recent gates. In the payback, a new gate boards what the airport's own gates board today, with the planning-guide figure of 100,000 a year as a floor.
- **Unmet demand** is given as a range, an order of magnitude. Its flight figure is an equivalent: airlines can also meet the demand with larger aircraft.
- **Payback** is deliberately simple: no operating cost, financing or construction period. It gives the earliest date the project can pay back, the first test before a full model. Its typical values (cost per gate, revenue per passenger, 2.5% growth) come from public announcements and FAA data and are always labelled as assumed.
- **Data coverage.** Delays cover domestic flights of US reporting carriers; passenger figures are departing passengers; land area is the whole property, runways included.

## 9. Next steps

Gate counts from the airports' own filings for the smaller airports, to extend the gate rule to all 397; FAA traffic forecasts per airport in place of a single growth rate; operating costs and financing in the payback; a dedicated speech stack (for example Deepgram for recognition and ElevenLabs for synthesis) for a hands-free conversation.
