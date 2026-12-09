import type { ValidatedItem, WriteResult } from './types.ts';

function daysBetween(fromISO: string, toISO: string): number {
  const from = Date.parse(`${fromISO}T00:00:00Z`);
  const to = Date.parse(`${toISO}T00:00:00Z`);
  return Math.round((to - from) / 86_400_000);
}

export interface DigestInput {
  meetingDate: string;
  decisions: ValidatedItem[];
  written: ValidatedItem[];
  reviewQueue: ValidatedItem[];
  results: WriteResult[];
}

/** Short follow-up digest: decisions, tasks by owner, review items, due-risk flags. */
export function buildDigest(input: DigestInput): string {
  const lines: string[] = [];
  lines.push(`# Meeting follow-up — ${input.meetingDate}`);
  lines.push('');

  lines.push('## Decisions');
  if (input.decisions.length === 0) lines.push('- None recorded.');
  for (const d of input.decisions) {
    lines.push(`- ${d.text} [${d.sourceLines.join(', ')}]`);
  }
  lines.push('');

  lines.push('## Tasks by owner');
  const byOwner = new Map<string, ValidatedItem[]>();
  for (const task of input.written.filter((t) => t.kind === 'action')) {
    const owner = task.owner ?? 'Unassigned';
    const list = byOwner.get(owner) ?? [];
    list.push(task);
    byOwner.set(owner, list);
  }
  if (byOwner.size === 0) lines.push('- No tasks written.');
  for (const [owner, tasks] of [...byOwner.entries()].sort()) {
    lines.push(`### ${owner}`);
    for (const task of tasks) {
      const due = task.due ? ` (due ${task.due})` : '';
      lines.push(`- ${task.text}${due} [${task.sourceLines.join(', ')}]`);
    }
  }
  lines.push('');

  const risky = input.written.filter((t) => {
    if (!t.due) return false;
    const delta = daysBetween(input.meetingDate, t.due);
    return delta <= 2;
  });
  lines.push('## Due-risk flags');
  if (risky.length === 0) lines.push('- Nothing due within 48h of the meeting.');
  for (const task of risky) {
    const delta = daysBetween(input.meetingDate, task.due ?? input.meetingDate);
    const label = delta < 0 ? `overdue by ${-delta}d` : `due in ${delta}d`;
    lines.push(`- ⚠ ${task.text} — ${label} (${task.due})`);
  }
  lines.push('');

  lines.push('## Needs review');
  if (input.reviewQueue.length === 0) lines.push('- Nothing waiting.');
  for (const item of input.reviewQueue) {
    lines.push(
      `- ${item.text} [${item.sourceLines.join(', ')}] — ${item.reviewReasons.join('; ')}`,
    );
  }
  lines.push('');

  const failures = input.results.filter((r) => !r.ok);
  const duplicates = input.results.filter((r) => r.duplicate).length;
  lines.push('## Write summary');
  lines.push(
    `- ${input.results.filter((r) => r.ok && !r.duplicate).length} writes, ${duplicates} duplicates suppressed, ${failures.length} failures.`,
  );
  for (const failure of failures) {
    lines.push(`- ✗ ${failure.sink} failed for ${failure.itemId}: ${failure.error ?? 'unknown error'}`);
  }
  return lines.join('\n');
}
