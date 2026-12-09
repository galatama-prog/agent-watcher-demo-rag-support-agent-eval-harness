# eval-harness — LLM evaluation harness

A small, dependency-free TypeScript harness for evaluating LLM systems:
labelled cases, pluggable graders, an LLM-judge interface with a
deterministic offline mock judge, judge calibration against human labels
(agreement + Cohen's kappa), and case-by-case regression diffing between
two system variants. Built as a portfolio proof for AI-agent work: every
number below comes from a run you can reproduce offline.

## Quick start

```sh
npm test        # 11 unit tests (graders, kappa math, diff logic, reports)
npm run demo    # calibration + v1/v2 regression diff; writes reports/
npm run typecheck # strict tsc check (needs `npm install` first, dev-only)
```

Requires Node ≥ 22.6 (runs TypeScript directly). No network, no API keys.

## Architecture

```
data/cases.json ──► runner ──► graders ──► RunResult ──► diff ──► report (md + json)
data/calibration.json ──► calibrate(judge) ──► agreement + Cohen's kappa
```

- **`src/types.ts`** — `EvalCase` (id, input, expected facts/citations/label, tags), `SystemUnderTest` (input → output), result types.
- **`src/graders.ts`** — five graders, each declaring which cases it applies to:
  - `exact` — normalised label equality for classification.
  - `key-fact` — every expected fact must appear in the answer (normalised matching with a small documented synonym/stem map).
  - `citation` — expected sources must be cited; citations outside a known-source registry are flagged as fabricated.
  - `schema` — JSON-shape validation: required non-empty strings, string arrays with minimum items, enum fields.
  - `judge` — wraps an `LLMJudge` for answer-quality scoring.
- **`src/judge.ts`** — `LLMJudge` interface + `MockJudge`, a deterministic rubric scorer (fact coverage with a per-missing-fact penalty, citation requirement with a hard cap when uncited, format checks, evasion penalties). It is a real scorer, not a constant, so calibration measures something.
- **`src/calibration.ts`** — agreement rate and Cohen's kappa from the 2×2 confusion matrix, with a per-item disagreement list.
- **`src/runner.ts`** — runs a system over cases, applies graders, summarises per-grader pass rates.
- **`src/diff.ts`** — compares two runs case-by-case: regressions, improvements, unchanged, flipped graders, per-tag breakdown.
- **`src/report.ts`** — structured JSON report + markdown rendering.
- **`src/demo-systems.ts`** — two demo support bots. **v2's regressions are seeded for demonstration** (dropped citations on billing topics, refund label merged into billing, truncated password answer) so the diff has something real to catch; v2 also genuinely fixes two v1 misses.

## Demo results (actual run)

Judge calibration, 20 human-labelled outputs:

| Metric | Value |
|---|---|
| Agreement | 80.0% (16/20) |
| Cohen's kappa | 0.583 |
| Confusion tp/fp/tn/fn | 10/2/6/2 |

The 4 disagreements are the honest hard cases, listed in the report:
two paraphrased-but-correct answers the lexical judge misses
("within a month" for "30 days"), and two fluent answers carrying a
subtly false extra claim ("refunds are instant") that a rubric judge
cannot catch without a contradiction check. First calibration run
scored 70% / κ 0.318; the rubric was then tightened (missing-fact
penalty, uncited-answer cap) — the labels were not touched.

Regression diff, support-bot v1 → v2 over 16 labelled cases
(10 support-QA + 6 classification):

| | v1 | v2 |
|---|---|---|
| Pass rate | 87.5% (14/16) | 56.3% (9/16) |
| Mean score | 0.922 | 0.836 |

Diff: **7 regressions** (4 citation drops on billing topics, 1 key-fact
loss on password reset, 2 refund-label merges), **2 improvements**
(export synonym understood, wish-phrased feature request classified),
7 unchanged pass, 0 unchanged fail. Per-tag breakdown shows the damage
concentrated in `billing` and `refunds` tags — exactly what a release
gate should surface before shipping v2.

## Plugging in real systems and a real judge

- **System under test:** any `(input, evalCase) => output` function.
  Wrap your agent/LLM call, return `{ answer, citations }` for QA or
  `{ label }` for classification, and pass it to `runEval`.
- **Real LLM judge:** implement `LLMJudge.judge()` with a model call
  (rubric prompt returning pass/score/rationale). Keep the calibration
  set and re-measure kappa before trusting it as a gate; a judge with
  κ < ~0.6 against your humans is a smoke alarm, not a release gate.
- **Cases:** add JSON cases with expected facts, citations, labels and
  tags. Grow the set from real failures; freeze a held-out slice you
  never tune against.

## Guardrails and limitations

- The mock judge is lexical: it misses deep paraphrases and cannot
  detect fluent-but-false extra claims (both failure modes are in the
  calibration set on purpose). It proves the harness mechanics offline;
  production grading needs a model judge plus contradiction checks.
- Kappa on 20 items is indicative, not precise — use hundreds of
  labelled items for release decisions, and report the confusion
  matrix alongside kappa (kappa is prevalence-sensitive).
- Key-fact matching is substring-based after normalisation; it can be
  gamed by keyword stuffing. Pair it with the judge and citation
  graders, as the demo does.
- Demo data is small and self-authored. Numbers demonstrate the
  harness, not production accuracy on any real support corpus.

## Runbook

1. Add or update cases in `data/cases.json` (one JSON object per case).
2. `npm test` — harness self-checks must stay green.
3. `npm run demo` — read `reports/report.md`: calibration first (is the
   judge trustworthy?), then per-grader rates, then the regression
   table. Any regression on a `billing`/`refunds`-class tag blocks a
   release until explained.
4. Before shipping a new variant, diff it against the current
   production variant and attach the report to the change.

## Portfolio blurb

Built an offline LLM evaluation harness in TypeScript (zero
dependencies): labelled-case runner with exact, key-fact, schema,
citation and judge graders, judge calibration against human labels
(80% agreement, Cohen's κ 0.583 on the demo set), and regression
diffing that caught 7 seeded regressions across billing/refund cases
while crediting 2 real improvements. 11/11 unit tests; every number
reproducible with `npm run demo`.
