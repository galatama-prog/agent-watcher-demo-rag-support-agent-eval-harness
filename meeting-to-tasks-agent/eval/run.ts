import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { approveAndWrite, buildDraft } from '../src/pipeline.ts';
import { JsonlSink, MarkdownChecklistSink, MockTaskApiSink } from '../src/sinks.ts';
import type { ValidatedItem } from '../src/types.ts';
import { EVAL_CASES, type EvalCase } from './transcripts.ts';

interface CaseResult {
  name: string;
  actionTP: number;
  actionProduced: number;
  actionExpected: number;
  decisionTP: number;
  decisionProduced: number;
  decisionExpected: number;
  ownerCorrect: number;
  ownerChecked: number;
  dueCorrect: number;
  dueChecked: number;
  citationsValid: number;
  citationsTotal: number;
  reviewOk: boolean;
  duplicatesCreated: number;
  problems: string[];
}

async function runCase(evalCase: EvalCase): Promise<CaseResult> {
  const draft = buildDraft(evalCase.transcript, { meetingDate: evalCase.meetingDate });
  const producedActions = draft.tasks.filter((t) => t.kind === 'action');
  const producedDecisions = draft.tasks.filter((t) => t.kind === 'decision');
  const problems: string[] = [];

  const usedActions = new Set<string>();
  let actionTP = 0;
  let ownerCorrect = 0;
  let dueCorrect = 0;
  let dueChecked = 0;
  for (const expected of evalCase.expectedActions) {
    const match = producedActions.find(
      (p) => !usedActions.has(p.id) && p.text.toLowerCase().includes(expected.includes),
    );
    if (!match) {
      problems.push(`missed action "${expected.includes}"`);
      continue;
    }
    usedActions.add(match.id);
    actionTP += 1;
    if (match.owner === expected.owner) ownerCorrect += 1;
    else problems.push(`owner for "${expected.includes}": got ${match.owner ?? 'none'}, want ${expected.owner}`);
    if (expected.due !== undefined) {
      dueChecked += 1;
      if (match.due === expected.due) dueCorrect += 1;
      else problems.push(`due for "${expected.includes}": got ${match.due ?? 'none'}, want ${expected.due}`);
    }
  }
  for (const produced of producedActions) {
    if (!usedActions.has(produced.id)) {
      problems.push(`unexpected action "${produced.text}"`);
    }
  }

  const usedDecisions = new Set<string>();
  let decisionTP = 0;
  for (const expected of evalCase.expectedDecisions) {
    const match = producedDecisions.find(
      (p) => !usedDecisions.has(p.id) && p.text.toLowerCase().includes(expected),
    );
    if (match) {
      usedDecisions.add(match.id);
      decisionTP += 1;
    } else {
      problems.push(`missed decision "${expected}"`);
    }
  }

  let reviewOk = true;
  for (const expected of evalCase.expectedReview) {
    const inReview = draft.reviewQueue.some((i) =>
      i.text.toLowerCase().includes(expected),
    );
    const inTasks = draft.tasks.some((i) => i.text.toLowerCase().includes(expected));
    if (!inReview || inTasks) {
      reviewOk = false;
      problems.push(`"${expected}" should be in review queue (inReview=${inReview}, inTasks=${inTasks})`);
    }
  }

  const allItems: ValidatedItem[] = [...draft.tasks, ...draft.reviewQueue];
  const citationsValid = allItems.filter((i) => i.citationValid).length;

  // Duplicate check: approve + write twice into the same sinks.
  const dir = mkdtempSync(join(tmpdir(), 'meeting-eval-'));
  const sinks = [
    new MarkdownChecklistSink(join(dir, 'tasks.md')),
    new JsonlSink(join(dir, 'tasks.jsonl')),
    new MockTaskApiSink(),
  ];
  await approveAndWrite(draft, { mode: 'all' }, sinks);
  const second = await approveAndWrite(draft, { mode: 'all' }, sinks);
  const duplicatesCreated = second.results.filter((r) => r.ok && !r.duplicate).length;
  if (duplicatesCreated > 0) problems.push(`re-run created ${duplicatesCreated} duplicate writes`);

  return {
    name: evalCase.name,
    actionTP,
    actionProduced: producedActions.length,
    actionExpected: evalCase.expectedActions.length,
    decisionTP,
    decisionProduced: producedDecisions.length,
    decisionExpected: evalCase.expectedDecisions.length,
    ownerCorrect,
    ownerChecked: actionTP,
    dueCorrect,
    dueChecked,
    citationsValid,
    citationsTotal: allItems.length,
    reviewOk,
    duplicatesCreated,
    problems,
  };
}

function pct(numerator: number, denominator: number): string {
  if (denominator === 0) return 'n/a';
  return `${((numerator / denominator) * 100).toFixed(1)}% (${numerator}/${denominator})`;
}

const results: CaseResult[] = [];
for (const evalCase of EVAL_CASES) {
  const result = await runCase(evalCase);
  results.push(result);
  const pass =
    result.problems.length === 0 &&
    result.actionTP === result.actionExpected &&
    result.decisionTP === result.decisionExpected;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${result.name}`);
  for (const problem of result.problems) console.log(`       - ${problem}`);
}

const sum = (pick: (r: CaseResult) => number): number =>
  results.reduce((acc, r) => acc + pick(r), 0);

console.log('');
console.log(`cases: ${results.length}`);
console.log(`action precision:   ${pct(sum((r) => r.actionTP), sum((r) => r.actionProduced))}`);
console.log(`action recall:      ${pct(sum((r) => r.actionTP), sum((r) => r.actionExpected))}`);
console.log(`decision precision: ${pct(sum((r) => r.decisionTP), sum((r) => r.decisionProduced))}`);
console.log(`decision recall:    ${pct(sum((r) => r.decisionTP), sum((r) => r.decisionExpected))}`);
console.log(`owner accuracy:     ${pct(sum((r) => r.ownerCorrect), sum((r) => r.ownerChecked))}`);
console.log(`due-date accuracy:  ${pct(sum((r) => r.dueCorrect), sum((r) => r.dueChecked))}`);
console.log(`citation validity:  ${pct(sum((r) => r.citationsValid), sum((r) => r.citationsTotal))}`);
console.log(`duplicate writes on re-run: ${sum((r) => r.duplicatesCreated)}`);
