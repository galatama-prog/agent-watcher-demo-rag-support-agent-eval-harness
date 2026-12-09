# AI Agent Portfolio — Muhamad Aprilian

[![CI](https://github.com/galatama-prog/agent-watcher-demo-rag-support-agent-eval-harness/actions/workflows/ci.yml/badge.svg)](https://github.com/galatama-prog/agent-watcher-demo-rag-support-agent-eval-harness/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/Node-%3E%3D22.6-brightgreen.svg)](https://nodejs.org)

Five tested, runnable demos of production-minded AI agent work: scheduled agents with approval guardrails, retrieval-augmented support with human escalation, LLM evaluation with judge calibration, Web3 contract-event alerting, and meeting-to-tasks extraction. Every number below comes from tests and evals in this repo — run them yourself.

All projects: TypeScript, zero runtime dependencies, MIT licensed, run fully offline (no API keys needed).

## Projects

### 1. [agent-watcher-demo](./agent-watcher-demo)
Scheduled monitoring agent with a bounded tool-calling harness: schema-validated steps, repair retries, timeouts, scoring gates, and a change-only digest (silence when nothing changed). Approval-guardrail pattern: nothing is sent, paid, or published without human confirmation.
- **What this proves:** I build scheduled agents that fail safe — malformed model output is repaired, out-of-order tool calls are rejected, and corrupt state stops the run instead of spamming false alerts.
- **Verified:** 10/10 unit tests, 6/6 failure-injection evals.

### 2. [rag-support-agent](./rag-support-agent)
Retrieval-augmented support agent over a 15-article help-center corpus. Answers carry citations to the exact source section; citations are validated, and a fail-closed confidence gate escalates to a human with a handoff summary instead of guessing.
- **What this proves:** I build support agents that cite their sources and know when to escalate — fabricated citations and weak evidence route to a human, never to a confident guess.
- **Verified:** 11/11 unit tests. On a 32-question labelled eval: retrieval hit@3 24/24, answer key-fact accuracy 24/24, citation correctness 24/24, out-of-scope escalation 8/8. (Closed demo corpus — see the project README for limitations and the production path.)

### 3. [eval-harness](./eval-harness)
Offline LLM evaluation harness: five graders (exact match, key-fact, schema, citation check with fabricated-citation detection, LLM-judge interface), judge calibration against human labels, and case-by-case regression diffing between system versions.
- **What this proves:** I measure agent quality instead of vibing it — calibrated judges, regression diffs, and honest agreement numbers before anything ships.
- **Verified:** 11/11 unit tests. Judge calibration: 80% agreement, Cohen's kappa 0.583 (20 items). Regression diff caught 7 regressions and 2 improvements across 16 cases (v2 regressions are seeded for demonstration and documented).

### 4. [web3-alert-agent](./web3-alert-agent)
EVM contract-event alert agent: polls `eth_getLogs`, decodes ERC-20 Transfer/Approval logs with BigInt amounts, applies watchlist and value-threshold rules, and delivers alerts to console, JSONL, or webhook sinks. Checkpointed dedupe with a reorg re-scan window means restarts and reorg replays never double-alert.
- **What this proves:** I build Web3 monitoring that survives restarts and reorgs — exact BigInt money math, malformed logs isolated, and no alert ever sent twice or lost to a dead webhook.
- **Verified:** 18/18 unit tests. On a 16-scenario labelled eval: alert precision 100% (14/14), recall 100% (14/14), duplicate alerts 0, missed events 0. (Scenarios are self-labelled against a mock chain — see the project README for limitations and the production path.)

### 5. [meeting-to-tasks-agent](./meeting-to-tasks-agent)
Turns meeting transcripts into decisions and action items (task, owner, due date), each cited to the exact transcript lines it came from. Citations are validated, ambiguous owners go to a review queue instead of being guessed, and nothing is written to task sinks until approved — with idempotency keys so re-runs never duplicate tasks.
- **What this proves:** I build extraction agents that show their sources, ask instead of guessing, and can't create duplicate work on a re-run.
- **Verified:** 18/18 unit tests. On a 6-transcript labelled eval: action precision/recall 100% (18/18), decision precision/recall 100% (5/5), owner accuracy 100%, due-date accuracy 100%, citation validity 100% (27/27), duplicate writes 0. (Transcripts are self-labelled — see the project README for limitations and the production path.)

## Quickstart

Requires **Node.js >= 22.6** (22 LTS or 24 recommended) — the projects run TypeScript directly via Node's native type stripping, so there is no build step and no install needed to run tests, demos, or evals.

```bash
git clone https://github.com/galatama-prog/agent-watcher-demo-rag-support-agent-eval-harness.git
cd agent-watcher-demo-rag-support-agent-eval-harness/agent-watcher-demo
npm test        # unit tests
npm run eval    # failure-injection eval suite
npm run demo    # scripted demo run
```

Every project follows the same pattern:

```bash
cd <project>
npm test            # unit tests
npm run demo        # demo (rag-support-agent's is interactive; type 'quit' to exit)
npm run eval        # labelled evaluation (agent-watcher-demo, rag-support-agent, web3-alert-agent, meeting-to-tasks-agent)
npm install         # dev-only: installs TypeScript for the typecheck below
npm run typecheck   # strict TypeScript check
```

CI runs tests, typechecks, and evals for all four projects on Node 22 and 24 on every push.

## How I work

- Agents stop and ask before anything is sent, paid, deleted, or published.
- Claims ship with tests and evals; weak metrics are reported with a fix path, not tuned away.
- Handover includes plain-language runbooks so owners can run and adjust agents themselves.

## Contact

Muhamad Aprilian — AI agent development, workflow automation, LLM evaluation.
Available for remote freelance work via Upwork.
