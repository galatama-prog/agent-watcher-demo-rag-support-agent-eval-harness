# RAG Support Agent

A retrieval-augmented support agent that answers customer questions from a
help-center corpus with **citations on every claim** — and escalates to a
human, with a handoff summary, whenever the evidence is weak. Built as a
portfolio demo: TypeScript, zero runtime dependencies, runs fully offline.

## Architecture

```
                ┌────────────────────┐
  corpus/*.md ──▶ chunker (heading-  │
  (15 articles) │ aware, ≤700 chars) │
                └─────────┬──────────┘
                          ▼
                ┌────────────────────┐      ┌──────────────────┐
  question ────▶│ BM25 retriever     │─────▶│ confidence gate  │
                │ (pluggable:        │      │ - score          │
                │  embeddings too)   │      │ - term coverage  │
                └────────────────────┘      │ - unknown terms  │
                                            │ - foreign entity │
                                            └────┬────────┬────┘
                                     confident   │        │  weak
                                                 ▼        ▼
                                    ┌──────────────┐  ┌────────────────┐
                                    │ answer       │  │ escalate       │
                                    │ composer     │  │ handoff summary│
                                    │ (LLM adapter)│  │ + queue        │
                                    └──────┬───────┘  └───────┬────────┘
                                           ▼                  ▼
                                    citation check ──▶ answer log (JSONL)
                                    (fabricated or
                                     missing cites
                                     → escalate)
```

- **Retrieval** — BM25 implemented from scratch (`src/bm25.ts`), with light
  stemming so "rotating"/"rotate" match. A `Retriever` interface lets you
  swap in embeddings: implement `Embedder` with your provider and pass
  `EmbeddingRetriever` to the agent (see `src/retriever.ts`). A
  deterministic hashing embedder ships as an offline stand-in.
- **Answering** — an `LLMAdapter` interface with a deterministic mock that
  composes extractive, cited answers offline. In production, implement the
  adapter with your model provider; the agent validates that every
  citation refers to a retrieved chunk and escalates otherwise.
- **Guardrails** — the gate fails closed: low retrieval score, poor term
  coverage, vocabulary the corpus doesn't know, or a third-party product
  name all escalate instead of guessing. Every decision is logged.

## Run it

Requires Node ≥ 22.6 (uses built-in TypeScript stripping; no build step,
no `npm install` needed).

```bash
npm run demo                                  # interactive Q&A
node src/cli.ts "How long do refunds take?"   # one-shot question
npm test                                      # 11 unit tests
npm run eval                                  # labelled eval suite
npm run typecheck                             # strict tsc check (needs `npm install` first, dev-only)
```

## Measured results (actual run, 2026-12-09)

Eval set: 32 labelled questions (24 in-scope with expected source doc +
key facts, 8 out-of-scope that must escalate), in `eval/qa.json`.

| Metric | Result |
| --- | --- |
| Retrieval hit@3 (expected doc in top 3) | 24/24 = 100% |
| In-scope answered (not escalated) | 24/24 = 100% |
| Answer key-fact accuracy | 24/24 = 100% |
| Citation rate (answers with ≥1 citation) | 24/24 = 100% |
| Citation correctness (cites expected doc) | 24/24 = 100% |
| Escalation recall on out-of-scope | 8/8 = 100% |
| Escalation precision | 8/8 = 100% |
| Unit tests | 11/11 pass |

**Read these numbers honestly:** this is a closed demo world — 15 short
articles and 32 questions written against them. Perfect scores here mean
the pipeline (chunk → retrieve → gate → cite/escalate) works end to end;
they do not predict accuracy on a real help center with thousands of
articles and paraphrased customer wording. The first eval run scored
91.7% key-fact accuracy and 75% escalation recall; the fixes (stemming,
rarity-weighted sentence selection, unknown-term and foreign-entity gate
signals) are in the code, not in a flattered eval set.

Known limits and the production fix path:

- Lexical retrieval misses true synonyms ("sign-in" vs "login" only
  partially handled by stemming). Fix: swap `BM25Retriever` for
  `EmbeddingRetriever` with a real embedding model; the interface is ready.
- The foreign-entity check is capitalisation-based, so a lowercase
  third-party mention ("my netflix bill") can slip through if generic
  terms match. Fix: a maintained entity blocklist or NER pass.
- Extractive answers quote the source rather than paraphrasing. Fix: plug
  a real LLM into `LLMAdapter`; citation validation already guards output.
- Next eval step: a larger held-out set with paraphrases and multi-hop
  questions, scored before any threshold tuning.

## Runbook (handover)

- **Daily:** skim `logs/answers.jsonl` escalations. Repeated escalations on
  one topic = a missing help-center article; write it, drop the `.md` into
  `corpus/`, restart — no code change needed.
- **Weekly:** run `npm run eval`. If hit@3 or key-fact accuracy drops
  after a corpus edit, the edit likely split a fact across chunks or
  renamed a heading; check the misses list the runner prints.
- **Tuning:** thresholds live in `src/gate.ts` (`DEFAULT_THRESHOLDS`).
  Raise `minCoverage` to escalate more (safer, more human load); lower it
  to answer more (riskier). Re-run evals after any change and record the
  numbers.
- **Never:** let the agent answer without citations, or lower thresholds
  to hit a deflection target without re-running the eval suite.

## Portfolio blurb

Built a RAG support agent that answers help-center questions with cited
sources and escalates to a human whenever evidence is weak — no guessing.
BM25 retrieval implemented from scratch with a pluggable embedding
interface, a fail-closed confidence gate (score, coverage, unknown-term
and foreign-entity checks), citation validation, and a full audit log.
Verified with 11/11 unit tests and a 32-question labelled eval (100%
retrieval hit@3, key-fact accuracy, and escalation recall on the demo
corpus), with limits and the production fix path documented. TypeScript,
zero dependencies, MIT licensed.
