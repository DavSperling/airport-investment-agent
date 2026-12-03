# Airport Investment Intelligence Agent

A chat agent that screens US airports for terminal-investment potential. Claude chooses the analysis and explains it; every figure, tier and ranking is computed by code from public BTS and OpenStreetMap data.

Design and scoring methodology: [docs/DESIGN.md](docs/DESIGN.md). Agent evaluation: [evals/REPORT.md](evals/REPORT.md).

## Run it

```bash
npm install
cp .env.example .env.local   # then set ANTHROPIC_API_KEY and ACCESS_CODE (both required)
npm run dev                  # http://localhost:3000
```

| Variable | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | **Required.** Claude API key |
| `ACCESS_CODE` | **Required.** Any code you choose (for example `demo`): the page asks for it and the API answers 401 without it. `/?code=...` enters it once and removes it from the address bar |
| `ANTHROPIC_MODEL` | Optional, defaults to `claude-opus-5-5` |
| `OPENAI_API_KEY` | Optional: turns on the live voice conversation, the OpenAI read-aloud voice, and the fallback model used when a call to Claude fails (`OPENAI_FALLBACK_MODEL`, default `gpt-5.5`) |

## Commands

| Command | What it does |
|---|---|
| `npm test` | Unit tests: scoring, tools, data fallback, access check |
| `npm run eval` | Runs the real agent on twenty-one questions and writes `evals/REPORT.md` (spends API credit) |
| `npm run ingest` | Re-downloads BTS data (about 370 MB, a few minutes) and rebuilds `data/*.json`; needs `unzip` |

## Layout

```
app/api/chat      streaming agent endpoint          lib/scoring   pure scoring functions
app/api/score     re-ranking without the model      lib/data      live API, cache, fallback, preloaded files
lib/agent         loop, prompt, the tools           data/         preloaded JSON and hand-entered tables
components/       chat, result cards, access gate   scripts/      ingest
app/api/voice     key for a live voice session      tests/        unit tests
app/api/speak     read-aloud voice                  evals/        agent evaluation
```
