import { RuleExtractor, type Extractor } from './extract.ts';
import { LLMExtractor } from './llm.ts';
import { parseTranscript, speakersOf } from './parser.ts';
import { idempotencyKey, type Sink } from './sinks.ts';
import { validateCitation } from './validate.ts';
import type {
  AgentConfig,
  Draft,
  ExtractedItem,
  Utterance,
  ValidatedItem,
  WriteResult,
} from './types.ts';

function reviewReasonsFor(
  item: ExtractedItem,
  citationValid: boolean,
  citationIssues: string[],
  threshold: number,
): string[] {
  const reasons: string[] = [];
  if (!citationValid) reasons.push(`citation invalid: ${citationIssues.join(', ')}`);
  if (item.ownerAmbiguous) reasons.push('owner is ambiguous');
  if (item.kind === 'action' && !item.owner && !item.ownerAmbiguous) {
    reasons.push('no owner named');
  }
  if (item.confidence < threshold) {
    reasons.push(`confidence ${item.confidence} below threshold ${threshold}`);
  }
  return reasons;
}

function toDraft(
  items: ExtractedItem[],
  utterances: Utterance[],
  config: AgentConfig,
  fallbackReason?: string,
): Draft {
  const threshold = config.confidenceThreshold ?? 0.75;
  const tasks: ValidatedItem[] = [];
  const reviewQueue: ValidatedItem[] = [];
  for (const item of items) {
    const verdict = validateCitation(item, utterances);
    const reasons = reviewReasonsFor(item, verdict.valid, verdict.issues, threshold);
    const validated: ValidatedItem = {
      ...item,
      citationValid: verdict.valid,
      citationIssues: verdict.issues,
      reviewReasons: reasons,
    };
    if (reasons.length === 0) tasks.push(validated);
    else reviewQueue.push(validated);
  }
  const draft: Draft = {
    meetingDate: config.meetingDate,
    speakers: speakersOf(utterances),
    tasks,
    reviewQueue,
  };
  if (fallbackReason !== undefined) draft.extractorFallback = fallbackReason;
  return draft;
}

/**
 * Parse → extract → validate → split into task list + review queue.
 * Nothing is written anywhere by this function; see approveAndWrite.
 */
export function buildDraft(
  transcript: string,
  config: AgentConfig,
  extractor: Extractor = new RuleExtractor(),
): Draft {
  const utterances = parseTranscript(transcript);
  const items = extractor.extract(utterances, {
    meetingDate: config.meetingDate,
    speakers: speakersOf(utterances),
  });
  return toDraft(items, utterances, config);
}

export async function buildDraftWithLLM(
  transcript: string,
  config: AgentConfig,
  extractor: LLMExtractor,
): Promise<Draft> {
  const utterances = parseTranscript(transcript);
  const items = await extractor.extractAsync(utterances, {
    meetingDate: config.meetingDate,
    speakers: speakersOf(utterances),
  });
  return toDraft(items, utterances, config, extractor.fallbackReason);
}

export type Approval =
  | { mode: 'all' }
  | { mode: 'ids'; ids: string[] }
  | { mode: 'none' };

/**
 * The approval gate: only items explicitly approved here are written.
 * Review-queue items can be approved by id after a human resolves them,
 * but 'all' approves only the clean task list.
 */
export function selectApproved(draft: Draft, approval: Approval): ValidatedItem[] {
  switch (approval.mode) {
    case 'all':
      return [...draft.tasks];
    case 'none':
      return [];
    case 'ids': {
      const wanted = new Set(approval.ids);
      return [...draft.tasks, ...draft.reviewQueue].filter((i) => wanted.has(i.id));
    }
  }
}

/**
 * Write approved items to every sink. Each sink/item pair is isolated:
 * a failure is recorded and never blocks the remaining writes.
 * Re-running with the same items yields duplicates, not new tasks.
 */
export async function writeApproved(
  items: ValidatedItem[],
  sinks: Sink[],
): Promise<WriteResult[]> {
  const results: WriteResult[] = [];
  for (const item of items) {
    const key = idempotencyKey(item);
    for (const sink of sinks) {
      try {
        results.push(await sink.write(item, key));
      } catch (error) {
        results.push({
          itemId: item.id,
          sink: sink.name,
          ok: false,
          duplicate: false,
          error: String(error),
        });
      }
    }
  }
  return results;
}

export async function approveAndWrite(
  draft: Draft,
  approval: Approval,
  sinks: Sink[],
): Promise<{ written: ValidatedItem[]; results: WriteResult[] }> {
  const written = selectApproved(draft, approval);
  const results = await writeApproved(written, sinks);
  return { written, results };
}
