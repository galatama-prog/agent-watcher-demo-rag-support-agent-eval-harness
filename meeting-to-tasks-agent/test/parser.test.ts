import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTranscript, TranscriptParseError } from '../src/parser.ts';
import { findDue } from '../src/dates.ts';

test('parser handles "Name: text" lines with stable ids', () => {
  const utterances = parseTranscript('Ana Ruiz: Hello.\nBen Cole: Hi there.');
  assert.equal(utterances.length, 2);
  assert.equal(utterances[0]?.id, 'L1');
  assert.equal(utterances[0]?.speaker, 'Ana Ruiz');
  assert.equal(utterances[1]?.id, 'L2');
});

test('parser handles bracketed and parenthesised timestamps', () => {
  const utterances = parseTranscript(
    '[09:31] Ana Ruiz: Starting now.\nBen Cole (09:32): Ready.',
  );
  assert.equal(utterances[0]?.timestamp, '09:31');
  assert.equal(utterances[0]?.speaker, 'Ana Ruiz');
  assert.equal(utterances[1]?.timestamp, '09:32');
  assert.equal(utterances[1]?.speaker, 'Ben Cole');
});

test('parser appends continuation lines to the previous utterance', () => {
  const utterances = parseTranscript(
    'Ana Ruiz: The deploy is blocked\nbecause the queue is full.\nBen Cole: Noted.',
  );
  assert.equal(utterances.length, 2);
  assert.match(utterances[0]?.text ?? '', /queue is full/);
});

test('parser rejects empty and utterance-free input with a clear error', () => {
  assert.throws(() => parseTranscript(''), TranscriptParseError);
  assert.throws(() => parseTranscript('   \n  '), TranscriptParseError);
  assert.throws(() => parseTranscript('just some prose without speakers'), TranscriptParseError);
});

test('dates resolve against the meeting date (Wednesday 2026-12-09)', () => {
  const meeting = '2026-12-09';
  assert.equal(findDue('send it tomorrow', meeting)?.due, '2026-12-10');
  assert.equal(findDue('by Friday', meeting)?.due, '2026-12-11');
  assert.equal(findDue('on Monday', meeting)?.due, '2026-12-14');
  assert.equal(findDue('by next Monday', meeting)?.due, '2026-12-21');
  assert.equal(findDue('by next week', meeting)?.due, '2026-12-16');
  assert.equal(findDue('in 3 days', meeting)?.due, '2026-12-12');
  assert.equal(findDue('by 2026-12-20', meeting)?.due, '2026-12-20');
  assert.equal(findDue('no date here', meeting), null);
});

test('weekday on the meeting day itself resolves to that day', () => {
  assert.equal(findDue('by Wednesday', '2026-12-09')?.due, '2026-12-09');
  assert.equal(findDue('by next Wednesday', '2026-12-09')?.due, '2026-12-16');
});
