import type { Utterance } from './types.ts';

export class TranscriptParseError extends Error {
  override name = 'TranscriptParseError';
}

const BRACKETED = /^\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*([^:]{1,60}?):\s*(.*)$/;
const PARENTHESISED = /^([^(:]{1,60}?)\s*\((\d{1,2}:\d{2}(?::\d{2})?)\):\s*(.*)$/;
const PLAIN = /^([^:]{1,60}?):\s+(.*)$/;

/** A speaker label looks like a name: 1-4 words, starts with a letter. */
function looksLikeSpeaker(label: string): boolean {
  const trimmed = label.trim();
  if (trimmed.length === 0 || trimmed.length > 40) return false;
  const words = trimmed.split(/\s+/);
  if (words.length > 4) return false;
  return /^[A-Za-z]/.test(trimmed) && !/[.!?]$/.test(trimmed);
}

/**
 * Parse a plain-text transcript into utterances with stable line ids.
 * Supported shapes: "Name: text", "[HH:MM] Name: text", "Name (HH:MM): text".
 * Lines matching none of these continue the previous utterance.
 * Throws TranscriptParseError on empty or utterance-free input.
 */
export function parseTranscript(input: string): Utterance[] {
  if (typeof input !== 'string' || input.trim().length === 0) {
    throw new TranscriptParseError('transcript is empty');
  }
  const utterances: Utterance[] = [];
  const lines = input.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? '';
    const line = raw.trim();
    if (line.length === 0) continue;
    const lineNo = i + 1;

    let speaker: string | undefined;
    let text: string | undefined;
    let timestamp: string | undefined;

    const bracketed = BRACKETED.exec(line);
    const parenthesised = bracketed ? null : PARENTHESISED.exec(line);
    const plain = bracketed || parenthesised ? null : PLAIN.exec(line);

    if (bracketed && looksLikeSpeaker(bracketed[2] ?? '')) {
      timestamp = bracketed[1];
      speaker = (bracketed[2] ?? '').trim();
      text = bracketed[3] ?? '';
    } else if (parenthesised && looksLikeSpeaker(parenthesised[1] ?? '')) {
      speaker = (parenthesised[1] ?? '').trim();
      timestamp = parenthesised[2];
      text = parenthesised[3] ?? '';
    } else if (plain && looksLikeSpeaker(plain[1] ?? '')) {
      speaker = (plain[1] ?? '').trim();
      text = plain[2] ?? '';
    }

    if (speaker !== undefined && text !== undefined) {
      const utterance: Utterance = {
        id: `L${lineNo}`,
        speaker,
        text: text.trim(),
        line: lineNo,
      };
      if (timestamp !== undefined) utterance.timestamp = timestamp;
      utterances.push(utterance);
    } else {
      const previous = utterances[utterances.length - 1];
      if (previous) {
        previous.text = `${previous.text} ${line}`.trim();
      }
      // Lines before the first speaker turn are ignored as preamble.
    }
  }
  if (utterances.length === 0) {
    throw new TranscriptParseError(
      'no speaker turns found; expected lines like "Name: text"',
    );
  }
  return utterances;
}

export function speakersOf(utterances: Utterance[]): string[] {
  const seen: string[] = [];
  for (const u of utterances) {
    if (!seen.includes(u.speaker)) seen.push(u.speaker);
  }
  return seen;
}
