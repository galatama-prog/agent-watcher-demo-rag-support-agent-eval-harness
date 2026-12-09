import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildDigest } from './digest.ts';
import { approveAndWrite, buildDraft } from './pipeline.ts';
import { JsonlSink, MarkdownChecklistSink, MockTaskApiSink } from './sinks.ts';
import type { ValidatedItem } from './types.ts';

const MEETING_DATE = '2026-12-09'; // Wednesday

const TRANSCRIPT = `Maya Chen: Morning everyone, let's run through the Lumen Labs launch checklist.
Jonas Weber: The staging deploy finished last night and smoke tests are green.
Priya Nair: Checkout conversion is up two points since the new payment sheet shipped.
Tom Alvarez: Support tickets about password resets doubled this week though.
Maya Chen: Let's start with the launch blockers.
Jonas Weber: The billing webhook retries are still dropping events under load.
Priya Nair: I looked at the logs, the retry queue saturates around 200 events a minute.
Maya Chen: We decided to move billing webhooks to the dedicated queue service.
Jonas Weber: I'll migrate the webhook workers to the new queue by Friday.
Priya Nair: I can pair on the load test once the migration is in staging.
Tom Alvarez: The help center article about refunds is out of date.
Maya Chen: Tom, can you update the refunds help article by tomorrow?
Tom Alvarez: Sure, I'll rewrite the refunds article by tomorrow.
Priya Nair: The pricing page still shows the old annual discount.
Maya Chen: Priya to fix the pricing page discount copy by 2026-12-15.
Priya Nair: Noted, the design team already approved the new copy.
Jonas Weber: What about the mobile crash on the settings screen?
Tom Alvarez: Crash rate is small but the reviews mention it a lot.
Maya Chen: Decision: we ship the settings crash fix in the 2.4.1 patch release.
Jonas Weber: I'll cut the 2.4.1 patch branch on Monday.
Priya Nair: Someone should check the analytics events for the new onboarding flow.
Maya Chen: Good point, let's park that until the data review.
Tom Alvarez: The onboarding emails have a broken unsubscribe link in the footer.
Maya Chen: Jonas will fix the unsubscribe link by tomorrow.
Jonas Weber: On it, that one is a one-line template change.
Priya Nair: We agreed to freeze new features after Friday until launch.
Maya Chen: Agreed, bug fixes only from Monday.
Tom Alvarez: I'll prepare the launch-day support rota by next week.
Priya Nair: I'll draft the launch announcement post by Friday.
Jonas Weber: The API rate limits need raising before the press embargo lifts.
Maya Chen: Jonas to raise the API rate limits by 2026-12-14.
Tom Alvarez: Legal still has not signed off on the updated terms page.
Maya Chen: I'll chase legal for the terms sign-off tomorrow.
Priya Nair: The status page needs the new region added before launch.
Maya Chen: Priya will add the new region to the status page by Friday.
Jonas Weber: I think that covers the blockers list.
Maya Chen: Thanks all, digest goes out after this call.`;

function showDraft(title: string, items: ValidatedItem[]): void {
  console.log(`\n${title} (${items.length}):`);
  for (const item of items) {
    const owner = item.owner ? ` @${item.owner}` : '';
    const due = item.due ? ` due ${item.due}` : '';
    const review = item.reviewReasons.length
      ? ` — review: ${item.reviewReasons.join('; ')}`
      : '';
    console.log(
      `  [${item.kind}] ${item.text}${owner}${due} [${item.sourceLines.join(', ')}] conf=${item.confidence}${review}`,
    );
  }
}

async function main(): Promise<void> {
  console.log(`Meeting-to-tasks demo — meeting date ${MEETING_DATE} (Wednesday)`);
  const draft = buildDraft(TRANSCRIPT, { meetingDate: MEETING_DATE });
  console.log(`Speakers: ${draft.speakers.join(', ')}`);
  showDraft('Draft task list (approval-ready)', draft.tasks);
  showDraft('Review queue (needs a human)', draft.reviewQueue);

  const outDir = mkdtempSync(join(tmpdir(), 'meeting-to-tasks-demo-'));
  const taskApi = new MockTaskApiSink();
  const sinks = [
    new MarkdownChecklistSink(join(outDir, 'tasks.md')),
    new JsonlSink(join(outDir, 'tasks.jsonl')),
    taskApi,
  ];

  console.log('\n[simulated approval] approving the clean task list only; review queue untouched.');
  const first = await approveAndWrite(draft, { mode: 'all' }, sinks);
  const created = first.results.filter((r) => r.ok && !r.duplicate).length;
  console.log(`First write: ${created} sink writes, task API now holds ${taskApi.list().length} tasks.`);

  const second = await approveAndWrite(draft, { mode: 'all' }, sinks);
  const dupes = second.results.filter((r) => r.duplicate).length;
  const recreated = second.results.filter((r) => r.ok && !r.duplicate).length;
  console.log(
    `Re-run with same approvals: ${recreated} new writes, ${dupes} duplicates suppressed (idempotency keys).`,
  );

  const decisions = first.written.filter((i) => i.kind === 'decision');
  const digest = buildDigest({
    meetingDate: MEETING_DATE,
    decisions,
    written: first.written,
    reviewQueue: draft.reviewQueue,
    results: [...first.results, ...second.results],
  });
  console.log(`\n${digest}`);
  console.log(`\nSink outputs in ${outDir} (tasks.md, tasks.jsonl).`);
}

await main();
