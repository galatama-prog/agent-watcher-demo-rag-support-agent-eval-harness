# Agent Watcher Demo

A scheduled agent watcher that scans listings, scores each one against strict
gates, and emits a **change-only digest** — silence when nothing changed.
Built as a portfolio demo for AI-agent / automation work: the same pattern
powers production watchers I run (scan → score → report only changes).

Zero dependencies. TypeScript (erasable syntax) on Node ≥ 22.6 — no build step.

## Run it

```bash
npm test          # 10 unit tests
npm run eval      # 6 eval cases (failure injection)
npm run demo      # day 1: scan data/feed-day1.json
npm run typecheck # strict tsc check (needs `npm install` first, dev-only)
node src/main.ts data/feed-day2.json data/state.json 2026-12-08   # day 2: diff
node src/main.ts data/feed-day2.json data/state.json 2026-12-08   # rerun: silent
```

Day 1 output:

```text
step 1: tool:fetch_listings
step 2: tool:score_all
step 3: tool:emit_digest
step 4: final (Watcher run complete.)
steps=4 repairs=0 toolRetries=0
Watcher digest — 2026-12-07
NEW     AI Agent Developer (Python, n8n, OpenAI API) ($20-30/hr, Worldwide) https://example.com/jobs/demo-001
NEW     Automation Specialist (MCP, APIs) ($25-40/hr, Asia) https://example.com/jobs/demo-004
reject  demo-002: location rejected (US only not eligible)
reject  demo-003: pay rejected (revenue-share, no upfront pay)
reject  demo-005: stale (17d old, gate is 7d)
```

Day 2 reports `NEW` / `CHANGED` (pay band moved) / `REMOVED`; an unchanged
rerun prints `No changes — staying silent.`

## Architecture

```text
            ┌──────────────────────── harness (src/harness.ts) ───────────────────────┐
            │  bounded loop · capped context · timeouts · repair budget               │
            └──────┬──────────────────────┬──────────────────────┬────────────────────┘
                   │ structured step      │ tool call            │ diff
            ┌──────▼───────┐      ┌───────▼────────┐     ┌───────▼────────┐
            │ model adapter│      │ tools          │     │ state          │
            │ (src/model)  │      │ fetch · score  │     │ seen-listings  │
            └──────────────┘      │ emit digest    │     │ JSON, diffed   │
                   │              └────────────────┘     └────────────────┘
            ┌──────▼───────┐
            │ validator    │  rejects malformed steps -> repair prompt -> retry
            │ (src/validate)│
            └──────────────┘
```

- **Model adapter** (`src/model.ts`) — the model only ever returns structured
  steps (`tool_call` or `final`). The demo ships a deterministic
  `ScriptedModel`; production swaps in an OpenAI/Claude adapter returning the
  same shapes. Harness, validator, and evals don't change.
- **Structured-output validation** (`src/validate.ts`) — every step is
  schema-checked before execution. Invalid steps are never executed; the
  error goes back as a repair prompt (bounded, `maxRepairs`).
- **Tools with failure containment** (`src/tools.ts`) — timeouts on model and
  tool calls, bounded retries on transient failures.
- **Scoring gates** (`src/gates.ts`) — location eligibility, stated pay
  (revenue-share rejected), freshness ≤ 7 days, stack overlap. Every
  rejection carries its reason.
- **Change-only state** (`src/state.ts`) — digest = diff vs last accepted
  state. No diff, no message.

## Evals

`npm run eval` injects the failure modes real models and tools produce and
asserts the harness still lands the correct outcome:

```text
PASS  happy path queues only gate-passing listings — queued demo-001, demo-004
PASS  malformed model step is repaired, run still succeeds — repairs=1
PASS  slow model step times out, repair recovers the run — repairs=1
PASS  transient tool failure is retried — toolRetries=1
PASS  unchanged rerun stays silent (change-only reporting) — second digest is null
PASS  day-2 diff reports new, changed, and removed — new=demo-006 changed=demo-001 removed=demo-004
Eval: 6/6 passed
```

## Where this pattern applies

- Daily market/job/lead digests: scan sources → typed extraction → strict
  filters → one clean report, only when something changed.
- Business-process automation: agents that call APIs/CRMs through validated
  tool steps, with evals proving behaviour before it touches production data.
- Monitoring agents: watchers that stay silent for weeks and speak up once,
  with evidence, when a gate trips.

## Production notes

- Replace the file feed with board APIs / webhooks / IMAP; keep the gates.
- Swap `ScriptedModel` for a real LLM adapter with structured outputs
  (OpenAI Responses API / Claude tool use) — validation and repair stay.
- Schedule with cron/systemd timers; persist state; alert on repair-budget
  exhaustion instead of failing silently.

## License

MIT
