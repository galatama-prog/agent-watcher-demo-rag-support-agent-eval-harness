# Meeting-to-Tasks Agent — cited action items with an approval gate

Turns a meeting transcript into decisions and action items (task, owner, due date), each cited to the exact transcript lines it came from. Nothing is written to any task system until a human approves the draft, and re-running the same transcript never creates duplicate tasks.

**What this proves:** an agent workflow where extraction is auditable (line-level citations), uncertain items are routed to review instead of guessed, writes wait for explicit approval, and every write is idempotent — the guardrail pattern clients ask for before letting an agent touch their task system.

TypeScript, zero runtime dependencies, runs fully offline (no API keys, no network in tests/demo/eval). MIT licensed.

## Architecture

```
transcript ──► parse ──► extract ──► validate ──► review / approve ──► sinks ──► digest
               │          │           │            │                    ├─ Markdown checklist
               │          │           │            │                    ├─ JSONL file
               │          │           │            │                    └─ task API (mock, idempotent)
               │          │           │            └─ approval gate: no writes before approval
               │          │           └─ citation check + confidence → review queue
               │          └─ rule extractor (offline) or LLM adapter (schema-validated, falls back)
               └─ "Name: text" / "[HH:MM] Name: text" / "Name (HH:MM): text", stable line ids
```

Key properties:

- **Every item is cited.** Extracted actions and decisions carry transcript line ids (`L12`), and a validator checks that each cited line exists and actually contains the owner name or task keywords. Fabricated or irrelevant citations are flagged for review, never silently accepted.
- **Uncertainty goes to review, not to a guess.** Ambiguous owners (two Alexes in the room), ownerless "someone should…" items, and low-confidence extractions land in a review queue with the reason attached.
- **Approval before writes.** Extraction produces a draft. Only explicitly approved items (all, or a per-item subset) reach a sink.
- **Re-runs are safe.** Each write carries an idempotency key (hash of normalized task + owner + due + source lines). Re-running the same transcript and approvals creates zero duplicate tasks, across restarts too — the Markdown and JSONL sinks reload their keys from disk.
- **Failures are isolated.** A failing sink records its error per item; other sinks and items still write.

## Quickstart

Requires Node ≥ 22.6 (TypeScript runs directly via type stripping; no build step). Tests, demo, and eval need no install; `typecheck` needs the devDependencies.

```bash
npm test            # 18 unit tests (node:test)
npm run demo        # scripted 37-line meeting, end to end, exits 0 without a TTY
npm run eval        # 6 labelled transcripts -> precision / recall / accuracy / duplicates
npm ci              # install devDependencies (typecheck only)
npm run typecheck   # tsc --noEmit, strict
```

The demo walks through: parse → extract → validate → draft + review queue → simulated approval (labelled as such) → writes to all three sinks → a re-run showing 42 duplicates suppressed and 0 new writes → a follow-up digest with decisions, tasks by owner, 48h due-risk flags, and the review queue.

## Configuration

```ts
buildDraft(transcript, {
  meetingDate: '2026-12-09',   // anchors "tomorrow", "by Friday", "next week"
  confidenceThreshold: 0.75,   // below this, items go to the review queue
});
```

- **Meeting date** anchors all relative due dates. Weekday names resolve to the next occurrence on or after the meeting date; "next <weekday>" adds 7 days to that occurrence; "next week" is +7 days; ISO dates pass through.
- **Extractors:** `RuleExtractor` (deterministic, offline default) or `LLMExtractor` wrapping an `LLMAdapter`. The LLM path demands strict JSON, schema-validates every field, rejects unknown citation lines, and falls back to the rule extractor — with the fallback reason recorded on the draft — when output is invalid. A deterministic `MockLLM` ships for offline runs and tests.
- **Sinks:** `MarkdownChecklistSink`, `JsonlSink`, `MockTaskApiSink` (in-process fake of an external task API, with a failure hook for tests). Swap in a real Todoist/Linear/Notion client behind the same `Sink` interface.

## Verified results

From actual runs of the commands above:

- **Tests:** 18/18 pass — parser shapes + malformed input, date resolution, owner ambiguity → review, fabricated-citation rejection, approval gate, per-item approval, dedupe across re-runs and restarts, sink failure isolation, LLM fallback paths, digest risk flags.
- **Eval (6 labelled transcripts — standup, planning, client call, messy/ambiguous, no-action-items, relative dates):**
  - Action precision 100% (18/18), action recall 100% (18/18)
  - Decision precision 100% (5/5), decision recall 100% (5/5)
  - Owner accuracy 100% (18/18), due-date accuracy 100% (18/18)
  - Citation validity 100% (27/27), duplicate writes on re-run: 0
- **Typecheck:** clean (`tsc --noEmit`, strict + exactOptionalPropertyTypes).

## Limitations

- The rule extractor is pattern-based: it catches explicit commitments ("I'll…", "Name to…", "action:…") and explicit decisions, but misses paraphrased or implicit ones ("that report probably needs a look" produces nothing). The eval transcripts are self-labelled by the same author as the extractor, so 100% proves spec compliance on these cases, not real-meeting accuracy.
- Speaker attribution is assumed done upstream (diarization/transcription is out of scope); the parser needs "Name:"-style turns.
- Date resolution is English-only and meeting-date anchored; "next Friday" conventions vary by team — the rule used here is documented in Configuration.
- Citation validation checks keyword/owner presence in cited lines, not semantic entailment; a real LLM extractor plus an entailment check would be the production upgrade.
- The mock task API is in-process. Production path: real LLM behind the adapter, real task-system/calendar integrations behind the `Sink` interface, a human review UI over the review queue, and per-team date/owner conventions as config.
