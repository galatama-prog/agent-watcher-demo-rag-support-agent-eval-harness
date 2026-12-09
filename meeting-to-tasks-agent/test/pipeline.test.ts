import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildDigest } from '../src/digest.ts';
import { LLMExtractor, MockLLM, type LLMAdapter } from '../src/llm.ts';
import { approveAndWrite, buildDraft, buildDraftWithLLM } from '../src/pipeline.ts';
import { parseTranscript } from '../src/parser.ts';
import { JsonlSink, MarkdownChecklistSink, MockTaskApiSink } from '../src/sinks.ts';
import { validateCitation } from '../src/validate.ts';
import type { ExtractedItem } from '../src/types.ts';

const MEETING = '2026-12-09';

test('extracts commitments, decisions, owners, and dues with citations', () => {
  const draft = buildDraft(
    `Ana Ruiz: I'll add a timeout alert by tomorrow.
Ben Cole: We decided to pause the beta rollout.
Ana Ruiz: Ben to rerun the failed export by 2026-12-12.`,
    { meetingDate: MEETING },
  );
  assert.equal(draft.tasks.length, 3);
  const alert = draft.tasks.find((t) => t.text.includes('timeout alert'));
  assert.equal(alert?.owner, 'Ana Ruiz');
  assert.equal(alert?.due, '2026-12-10');
  assert.deepEqual(alert?.sourceLines, ['L1']);
  const decision = draft.tasks.find((t) => t.kind === 'decision');
  assert.match(decision?.text ?? '', /pause the beta rollout/i);
});

test('ambiguous first-name owner lands in review, never guessed', () => {
  const draft = buildDraft(
    `Alex Chen: Alex to merge the branches by Friday.
Alex Rivera: I'll review the merged result by Monday.`,
    { meetingDate: '2026-12-10' },
  );
  assert.equal(draft.reviewQueue.length, 1);
  assert.match(draft.reviewQueue[0]?.reviewReasons.join(' ') ?? '', /ambiguous/);
  assert.equal(draft.tasks.length, 1);
  assert.equal(draft.tasks[0]?.owner, 'Alex Rivera');
});

test('ownerless "someone should" goes to review', () => {
  const draft = buildDraft('Sam Ortiz: Someone should email the beta group.', {
    meetingDate: MEETING,
  });
  assert.equal(draft.tasks.length, 0);
  assert.equal(draft.reviewQueue.length, 1);
});

test('citation validator catches fabricated and irrelevant citations', () => {
  const utterances = parseTranscript('Ana Ruiz: The deploy is green.\nBen Cole: Traffic is steady.');
  const fabricated: ExtractedItem = {
    id: 'x1',
    kind: 'action',
    text: 'Send the contract draft',
    owner: 'Ana Ruiz',
    sourceLines: ['L99'],
    confidence: 0.9,
    extractor: 'test',
  };
  assert.equal(validateCitation(fabricated, utterances).valid, false);
  const irrelevant: ExtractedItem = { ...fabricated, id: 'x2', sourceLines: ['L2'] };
  assert.equal(validateCitation(irrelevant, utterances).valid, false);
  const real: ExtractedItem = {
    ...fabricated,
    id: 'x3',
    text: 'Confirm the deploy is green',
    sourceLines: ['L1'],
  };
  assert.equal(validateCitation(real, utterances).valid, true);
});

test('approval gate: nothing is written without approval', async () => {
  const draft = buildDraft("Ana Ruiz: I'll send the report by Friday.", {
    meetingDate: MEETING,
  });
  const api = new MockTaskApiSink();
  const none = await approveAndWrite(draft, { mode: 'none' }, [api]);
  assert.equal(none.results.length, 0);
  assert.equal(api.list().length, 0);
  const approved = await approveAndWrite(draft, { mode: 'all' }, [api]);
  assert.equal(approved.results.filter((r) => r.ok).length, 1);
  assert.equal(api.list().length, 1);
});

test('per-item approval writes only the approved subset', async () => {
  const draft = buildDraft(
    `Ana Ruiz: I'll send the report by Friday.
Ben Cole: I'll update the dashboard by Monday.`,
    { meetingDate: MEETING },
  );
  const api = new MockTaskApiSink();
  const first = draft.tasks[0];
  assert.ok(first);
  await approveAndWrite(draft, { mode: 'ids', ids: [first.id] }, [api]);
  assert.equal(api.list().length, 1);
  assert.match(api.list()[0]?.title ?? '', /report/);
});

test('re-running the same transcript creates zero duplicate tasks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meeting-test-'));
  const transcript = `Ana Ruiz: I'll send the report by Friday.
Ben Cole: We decided to freeze the API.`;
  const draft = buildDraft(transcript, { meetingDate: MEETING });
  const api = new MockTaskApiSink();
  const sinks = [
    new MarkdownChecklistSink(join(dir, 'tasks.md')),
    new JsonlSink(join(dir, 'tasks.jsonl')),
    api,
  ];
  await approveAndWrite(draft, { mode: 'all' }, sinks);
  const second = await approveAndWrite(draft, { mode: 'all' }, sinks);
  assert.equal(second.results.filter((r) => r.ok && !r.duplicate).length, 0);
  assert.equal(api.list().length, 2);
  // Fresh sink instances over the same files also dedupe (restart safety).
  const restarted = [
    new MarkdownChecklistSink(join(dir, 'tasks.md')),
    new JsonlSink(join(dir, 'tasks.jsonl')),
  ];
  const third = await approveAndWrite(draft, { mode: 'all' }, restarted);
  assert.equal(third.results.filter((r) => r.ok && !r.duplicate).length, 0);
  const md = readFileSync(join(dir, 'tasks.md'), 'utf8');
  assert.equal(md.match(/- \[ \]/g)?.length, 1);
});

test('sink failure is isolated: other sinks and items still write', async () => {
  const draft = buildDraft(
    `Ana Ruiz: I'll send the report by Friday.
Ben Cole: I'll update the dashboard by Monday.`,
    { meetingDate: MEETING },
  );
  const flaky = new MockTaskApiSink((item) => item.text.includes('report'));
  const healthy = new MockTaskApiSink();
  const { results } = await approveAndWrite(draft, { mode: 'all' }, [flaky, healthy]);
  assert.equal(results.filter((r) => !r.ok).length, 1);
  assert.equal(healthy.list().length, 2);
  assert.equal(flaky.list().length, 1);
});

test('LLM mock output is schema-validated and used when valid', async () => {
  const extractor = new LLMExtractor(new MockLLM());
  const draft = await buildDraftWithLLM(
    `Ana Ruiz: I'll send the report by Friday.
Ben Cole: We decided to freeze the API.`,
    { meetingDate: MEETING },
    extractor,
  );
  assert.equal(draft.extractorFallback, undefined);
  assert.equal(draft.tasks.length, 2);
  assert.equal(draft.tasks[0]?.extractor, 'mock-llm');
});

test('invalid LLM output falls back to rules and records the fallback', async () => {
  const broken: LLMAdapter = {
    name: 'broken-llm',
    async complete() {
      return 'Sure! Here are the tasks you asked for: send report, freeze API.';
    },
  };
  const extractor = new LLMExtractor(broken);
  const draft = await buildDraftWithLLM("Ana Ruiz: I'll send the report by Friday.", {
    meetingDate: MEETING,
  }, extractor);
  assert.match(draft.extractorFallback ?? '', /non-JSON|schema/);
  assert.equal(draft.tasks.length, 1);
  assert.equal(draft.tasks[0]?.extractor, 'rules');
});

test('LLM citing unknown lines falls back instead of trusting it', async () => {
  const hallucinating: LLMAdapter = {
    name: 'hallucinating-llm',
    async complete() {
      return JSON.stringify({
        items: [
          { kind: 'action', text: 'Send the report', owner: 'Ana Ruiz', sourceLines: ['L42'] },
        ],
      });
    },
  };
  const extractor = new LLMExtractor(hallucinating);
  const draft = await buildDraftWithLLM("Ana Ruiz: I'll send the report by Friday.", {
    meetingDate: MEETING,
  }, extractor);
  assert.match(draft.extractorFallback ?? '', /unknown transcript lines/);
});

test('digest flags tasks due within 48h and lists review items', async () => {
  const draft = buildDraft(
    `Ana Ruiz: I'll send the report by tomorrow.
Ben Cole: Someone should water the office plants.`,
    { meetingDate: MEETING },
  );
  const api = new MockTaskApiSink();
  const { written, results } = await approveAndWrite(draft, { mode: 'all' }, [api]);
  const digest = buildDigest({
    meetingDate: MEETING,
    decisions: [],
    written,
    reviewQueue: draft.reviewQueue,
    results,
  });
  assert.match(digest, /Due-risk flags/);
  assert.match(digest, /⚠ Send the report/);
  assert.match(digest, /Needs review/);
  assert.match(digest, /water the office plants/i);
});
