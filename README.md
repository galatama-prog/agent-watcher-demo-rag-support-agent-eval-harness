# AI Agent Portfolio — Muhamad Aprilian

Three tested, runnable demos of production-minded AI agent work: scheduled agents with approval guardrails, retrieval-augmented support with human escalation, and LLM evaluation with judge calibration. Every number below comes from tests and evals in this repo — run them yourself.

All projects: TypeScript, zero runtime dependencies, MIT licensed, run fully offline (no API keys needed).

## Projects

### 1. [agent-watcher-demo](./agent-watcher-demo)
Scheduled monitoring agent with a bounded tool-calling harness: schema-validated steps, repair retries, timeouts, scoring gates, and a change-only digest (silence when nothing changed). Approval-guardrail pattern: nothing is sent, paid, or published without human confirmation.
- **Verified:** 7/7 unit tests, 6/6 failure-injection evals.

### 2. [rag-support-agent](./rag-support-agent)
Retrieval-augmented support agent over a 15-article help-center corpus. Answers carry citations to the exact source section; citations are validated, and a fail-closed confidence gate escalates to a human with a handoff summary instead of guessing.
- **Verified:** 10/10 unit tests. On a 32-question labelled eval: retrieval hit@3 24/24, answer key-fact accuracy 24/24, citation correctness 24/24, out-of-scope escalation 8/8. (Closed demo corpus — see the project README for limitations and the production path.)

### 3. [eval-harness](./eval-harness)
Offline LLM evaluation harness: five graders (exact match, key-fact, schema, citation check with fabricated-citation detection, LLM-judge interface), judge calibration against human labels, and case-by-case regression diffing between system versions.
- **Verified:** 10/10 unit tests. Judge calibration: 80% agreement, Cohen's kappa 0.583 (20 items). Regression diff caught 7 regressions and 2 improvements across 16 cases (v2 regressions are seeded for demonstration and documented).

## Run any project

```bash
cd <project>
npm test        # unit tests
npm run demo    # interactive demo (rag-support-agent, eval-harness)
npm run eval    # rag-support-agent evaluation
```

## How I work

- Agents stop and ask before anything is sent, paid, deleted, or published.
- Claims ship with tests and evals; weak metrics are reported with a fix path, not tuned away.
- Handover includes plain-language runbooks so owners can run and adjust agents themselves.

## Contact

Muhamad Aprilian — AI agent development, workflow automation, LLM evaluation.
Available for remote freelance work via Upwork.
