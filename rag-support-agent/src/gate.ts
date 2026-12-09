// Confidence gate: decides answer vs escalate-to-human.
//
// Two signals, both computed from retrieval output (no model call):
//  1. Normalised top score — BM25 top score scaled into 0..1.
//  2. Term coverage — fraction of the question's content terms that appear
//     in the top chunk. Out-of-scope questions share few terms with any
//     chunk, so coverage stays low even when a stray term matches.
//
// The gate fails closed: weak evidence escalates with a handoff summary
// instead of producing a guess.

import { stem, uniqueTerms } from "./tokenize.ts";
import type { ScoredChunk } from "./types.ts";

export interface GateDecision {
  answer: boolean;
  confidence: number;
  reason: string;
}

export interface GateThresholds {
  minConfidence: number;
  minCoverage: number;
  /** Escalate when more than this fraction of question terms are unknown
   *  to the corpus vocabulary (third-party entities, off-topic words). */
  maxUnknownRatio: number;
}

export const DEFAULT_THRESHOLDS: GateThresholds = {
  minConfidence: 0.35,
  minCoverage: 0.34,
  maxUnknownRatio: 0.4,
};

/** Fraction of question content terms absent from the corpus vocabulary. */
export function unknownRatio(question: string, vocab?: Set<string>): number {
  if (!vocab) return 0;
  const qTerms = uniqueTerms(question);
  if (qTerms.length === 0) return 0;
  return qTerms.filter((t) => !vocab.has(t)).length / qTerms.length;
}

/**
 * Capitalised entities in the question (excluding the first word) whose
 * stemmed form is absent from the corpus vocabulary — e.g. a third-party
 * product name. A support agent must not answer about other companies'
 * products just because generic words ("cancel", "subscription") match.
 */
export function unknownEntities(question: string, vocab?: Set<string>): string[] {
  if (!vocab) return [];
  const words = question.split(/\s+/);
  const entities: string[] = [];
  words.forEach((word, i) => {
    if (i === 0) return;
    // Sentence-initial words are capitalised by grammar, not entities.
    if (/[.!?]$/.test(words[i - 1])) return;
    // Tokens with digits (e.g. "2FA") are codes, not entity names.
    if (/\d/.test(word)) return;
    const clean = word.replace(/[^A-Za-z]/g, "");
    if (clean.length < 3) return;
    if (/^[A-Z]/.test(clean) && !vocab.has(stem(clean.toLowerCase()))) {
      entities.push(clean);
    }
  });
  return entities;
}

export function coverage(question: string, retrieved: ScoredChunk[]): number {
  const qTerms = uniqueTerms(question);
  if (qTerms.length === 0 || retrieved.length === 0) return 0;
  const topTerms = new Set(retrieved[0].chunk.terms);
  const hit = qTerms.filter((t) => topTerms.has(t)).length;
  return hit / qTerms.length;
}

export function confidence(question: string, retrieved: ScoredChunk[]): number {
  if (retrieved.length === 0) return 0;
  const top = retrieved[0].score;
  // Squash BM25 score (unbounded, typically 0..12 here) into 0..1.
  const scorePart = top / (top + 4);
  const cov = coverage(question, retrieved);
  return 0.5 * scorePart + 0.5 * cov;
}

export function gate(
  question: string,
  retrieved: ScoredChunk[],
  thresholds: GateThresholds = DEFAULT_THRESHOLDS,
  vocab?: Set<string>,
): GateDecision {
  const conf = confidence(question, retrieved);
  const cov = coverage(question, retrieved);
  const entities = unknownEntities(question, vocab);
  if (entities.length > 0) {
    return {
      answer: false,
      confidence: conf,
      reason: `question mentions an external product or entity not covered by the help center (${entities.join(", ")})`,
    };
  }
  const unknown = unknownRatio(question, vocab);
  if (unknown > thresholds.maxUnknownRatio) {
    return {
      answer: false,
      confidence: conf,
      reason: `question mentions topics outside the help center (unknown-term ratio ${unknown.toFixed(2)})`,
    };
  }
  if (retrieved.length === 0) {
    return { answer: false, confidence: 0, reason: "no relevant help-center content found" };
  }
  if (cov < thresholds.minCoverage) {
    return {
      answer: false,
      confidence: conf,
      reason: `question terms poorly covered by best match (coverage ${cov.toFixed(2)})`,
    };
  }
  if (conf < thresholds.minConfidence) {
    return {
      answer: false,
      confidence: conf,
      reason: `retrieval confidence too low (${conf.toFixed(2)})`,
    };
  }
  return { answer: true, confidence: conf, reason: "sufficient evidence in help center" };
}
