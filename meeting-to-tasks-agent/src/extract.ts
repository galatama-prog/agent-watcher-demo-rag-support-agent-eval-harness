import { findDue, stripDuePhrase } from './dates.ts';
import type { ExtractedItem, Utterance } from './types.ts';

export interface ExtractContext {
  meetingDate: string;
  speakers: string[];
}

export interface Extractor {
  readonly name: string;
  extract(utterances: Utterance[], ctx: ExtractContext): ExtractedItem[];
}

interface OwnerResolution {
  owner?: string;
  ambiguous: boolean;
}

function firstName(full: string): string {
  return (full.split(/\s+/)[0] ?? full).toLowerCase();
}

/** Resolve a name reference against the speaker roster. */
export function resolveOwner(reference: string, speakers: string[]): OwnerResolution {
  const ref = reference.trim().toLowerCase();
  const exact = speakers.find((s) => s.toLowerCase() === ref);
  if (exact) return { owner: exact, ambiguous: false };
  const firstMatches = speakers.filter((s) => firstName(s) === firstName(ref));
  const unique = firstMatches[0];
  if (firstMatches.length === 1 && unique !== undefined) {
    return { owner: unique, ambiguous: false };
  }
  if (firstMatches.length > 1) return { ambiguous: true };
  // Not on the roster: treat as a named external owner, title-cased.
  const titled = reference
    .trim()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  return { owner: titled, ambiguous: false };
}

const NON_NAMES = new Set([
  'we', 'the', 'it', 'this', 'that', 'someone', 'everyone', 'nobody',
  'there', 'here', 'what', 'when', 'ok', 'okay', 'so', 'but', 'and',
  'thanks', 'thank', 'yes', 'no', 'sure', 'right', 'well', 'now',
  'today', 'tomorrow', 'next', 'last', 'action', 'decision',
]);

function cleanTask(raw: string, meetingDate: string): { text: string; due?: string } {
  let text = raw.trim().replace(/\s+/g, ' ').replace(/[.?!\s]+$/, '');
  const dueMatch = findDue(text, meetingDate);
  if (dueMatch) text = stripDuePhrase(text, dueMatch.phrase);
  text = text.replace(/[.?!\s]+$/, '').trim();
  if (text.length > 0) text = text.charAt(0).toUpperCase() + text.slice(1);
  const result: { text: string; due?: string } = { text };
  if (dueMatch) result.due = dueMatch.due;
  return result;
}

let itemCounter = 0;
function nextId(): string {
  itemCounter += 1;
  return `item-${itemCounter}`;
}

function makeAction(
  rawTask: string,
  utterance: Utterance,
  ctx: ExtractContext,
  baseConfidence: number,
  ownerRef?: string,
): ExtractedItem {
  const { text, due } = cleanTask(rawTask, ctx.meetingDate);
  const item: ExtractedItem = {
    id: nextId(),
    kind: 'action',
    text,
    sourceLines: [utterance.id],
    confidence: baseConfidence,
    extractor: 'rules',
  };
  if (ownerRef !== undefined) {
    const resolved = resolveOwner(ownerRef, ctx.speakers);
    if (resolved.owner !== undefined) {
      item.owner = resolved.owner;
      item.confidence += 0.05;
    }
    if (resolved.ambiguous) item.ownerAmbiguous = true;
  }
  if (due !== undefined) {
    item.due = due;
    item.confidence += 0.05;
  }
  item.confidence = Math.min(0.99, Math.round(item.confidence * 100) / 100);
  return item;
}

function makeDecision(rawText: string, utterance: Utterance): ExtractedItem {
  const text = rawText.trim().replace(/[.\s]+$/, '');
  return {
    id: nextId(),
    kind: 'decision',
    text: text.charAt(0).toUpperCase() + text.slice(1),
    sourceLines: [utterance.id],
    confidence: 0.9,
    extractor: 'rules',
  };
}

const NAME = "([A-Z][a-z]+(?: [A-Z][a-z]+)?)";

/**
 * Deterministic offline extractor. Pattern order matters: explicit
 * markers first, then commitments, then requests, then ownerless items.
 */
export class RuleExtractor implements Extractor {
  readonly name = 'rules';

  extract(utterances: Utterance[], ctx: ExtractContext): ExtractedItem[] {
    itemCounter = 0;
    const items: ExtractedItem[] = [];
    for (const u of utterances) {
      const item = this.extractFrom(u, ctx);
      if (item) items.push(item);
    }
    return items;
  }

  private extractFrom(u: Utterance, ctx: ExtractContext): ExtractedItem | null {
    const text = u.text.trim();

    const actionMarker = /^action:\s*(.+)$/i.exec(text);
    if (actionMarker?.[1]) {
      const inner = actionMarker[1];
      const named = new RegExp(`^${NAME}\\s+to\\s+(.+)$`).exec(inner);
      if (named?.[1] && named[2] && !NON_NAMES.has(firstName(named[1]))) {
        return makeAction(named[2], u, ctx, 0.95, named[1]);
      }
      return makeAction(inner, u, ctx, 0.95, u.speaker);
    }

    const decisionMarker = /^decision:\s*(.+)$/i.exec(text);
    if (decisionMarker?.[1]) return makeDecision(decisionMarker[1], u);

    const decided = /\bwe (?:decided|agreed) to\s+(.+)$/i.exec(text);
    if (decided?.[1]) return makeDecision(decided[1], u);
    const decisionIs = /\bdecision is to\s+(.+)$/i.exec(text);
    if (decisionIs?.[1]) return makeDecision(decisionIs[1], u);

    const commitment = /\bI(?:'ll| will)\s+(.+)$/i.exec(text);
    if (commitment?.[1]) return makeAction(commitment[1], u, ctx, 0.9, u.speaker);

    const request = new RegExp(`^${NAME},?\\s+(?:can|could) you\\s+(.+)$`).exec(text);
    if (request?.[1] && request[2] && !NON_NAMES.has(firstName(request[1]))) {
      return makeAction(request[2], u, ctx, 0.7, request[1]);
    }

    const namedWill = new RegExp(`\\b${NAME}\\s+will\\s+(.+)$`).exec(text);
    if (namedWill?.[1] && namedWill[2] && !NON_NAMES.has(firstName(namedWill[1]))) {
      return makeAction(namedWill[2], u, ctx, 0.85, namedWill[1]);
    }

    const namedTo = new RegExp(`^${NAME}\\s+to\\s+(.+)$`).exec(text);
    if (namedTo?.[1] && namedTo[2] && !NON_NAMES.has(firstName(namedTo[1]))) {
      return makeAction(namedTo[2], u, ctx, 0.85, namedTo[1]);
    }

    const someone = /\bsomeone\s+(?:should|needs to)\s+(.+)$/i.exec(text);
    if (someone?.[1]) return makeAction(someone[1], u, ctx, 0.5);

    const weNeed = /\bwe need to\s+(.+)$/i.exec(text);
    if (weNeed?.[1]) return makeAction(weNeed[1], u, ctx, 0.5);

    return null;
  }
}
