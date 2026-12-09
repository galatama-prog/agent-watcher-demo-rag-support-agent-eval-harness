// LLM adapter interface + deterministic offline mock.
//
// Production: implement LLMAdapter with your provider's chat call, passing
// the retrieved chunks as context and instructing the model to cite chunk
// ids. The agent validates that every citation in the output refers to a
// retrieved chunk; uncited or fabricated citations trigger escalation.
//
// MockLLM is deterministic and network-free: it composes an extractive
// answer from the provided context, so the full pipeline (including the
// citation-validation path) runs and is testable offline.

import { uniqueTerms } from "./tokenize.ts";
import type { ScoredChunk } from "./types.ts";

export interface LLMAdapter {
  complete(question: string, context: ScoredChunk[]): string;
}

function sentencesOf(text: string): string[] {
  return (text.match(/[^.!?]+[.!?]+/g) ?? [text]).map((s) => s.trim()).filter(Boolean);
}

/**
 * Extractive synthesis: rank sentences from the retrieved chunks by
 * query-term overlap (chunk rank breaks ties), keep the best few, and
 * attach the source chunk citation to each sentence.
 */
export function composeExtractiveAnswer(
  question: string,
  context: ScoredChunk[],
  maxSentences = 4,
): string {
  const qTerms = new Set(uniqueTerms(question));
  // Rarity weight: terms appearing in few retrieved chunks count more, so
  // a short sentence carrying the rare fact ("SMS codes are not
  // supported") is not crowded out by generic high-overlap sentences.
  const chunkFreq = new Map<string, number>();
  for (const sc of context) {
    for (const t of new Set(sc.chunk.terms)) {
      chunkFreq.set(t, (chunkFreq.get(t) ?? 0) + 1);
    }
  }
  const weight = (t: string) => 1 / (1 + (chunkFreq.get(t) ?? 0));

  // Anchor terms: query terms matched by strongly-retrieved chunks
  // (score >= 70% of the top chunk). A sentence must contain at least
  // one anchor term. Without this, rarity weighting lets a weak chunk
  // leak an off-topic sentence that shares only a rare stem with the
  // question (e.g. "Revoked keys stop working immediately" answering
  // "How do refunds work?" via the stem "work").
  const maxChunkScore = Math.max(...context.map((c) => c.score), 0);
  const strongTerms = new Set<string>();
  for (const sc of context) {
    if (sc.score < maxChunkScore * 0.7) continue;
    for (const t of qTerms) if (sc.chunk.terms.includes(t)) strongTerms.add(t);
  }
  const anchorTerms = strongTerms.size > 0 ? strongTerms : qTerms;

  const candidates: { sentence: string; chunkId: string; score: number }[] = [];
  context.forEach((sc, rank) => {
    const chunkRatio = maxChunkScore > 0 ? sc.score / maxChunkScore : 1;
    for (const sentence of sentencesOf(sc.chunk.text)) {
      const sTerms = new Set(uniqueTerms(sentence));
      if (![...anchorTerms].some((t) => sTerms.has(t))) continue;
      let score = 0;
      for (const t of qTerms) if (sTerms.has(t)) score += weight(t);
      if (score === 0) continue;
      candidates.push({
        sentence,
        chunkId: sc.chunk.id,
        score: score * chunkRatio + (context.length - rank) * 0.01,
      });
    }
  });
  candidates.sort((a, b) => b.score - a.score);
  const picked: typeof candidates = [];
  const seen = new Set<string>();
  // Diversity first: best sentence from each of the top-2 chunks, then fill.
  // Relevance is enforced by the anchor-term filter above, not a score
  // floor: a floor relative to the best sentence would cut fact-carrying
  // sentences that match fewer query terms than the top sentence.
  const topChunkIds = context.slice(0, 2).map((c) => c.chunk.id);
  for (const chunkId of topChunkIds) {
    const best = candidates.find((c) => c.chunkId === chunkId);
    if (best && !seen.has(best.sentence.toLowerCase())) {
      seen.add(best.sentence.toLowerCase());
      picked.push(best);
    }
  }
  for (const c of candidates) {
    if (picked.length >= maxSentences) break;
    const key = c.sentence.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(c);
  }
  picked.sort((a, b) => b.score - a.score);
  return picked.map((p) => `${p.sentence} [${p.chunkId}]`).join(" ");
}

export class MockLLM implements LLMAdapter {
  complete(question: string, context: ScoredChunk[]): string {
    return composeExtractiveAnswer(question, context);
  }
}

/** Extract citation ids like [refunds#2] from an answer string. */
export function extractCitations(answer: string): string[] {
  return [...answer.matchAll(/\[([a-z0-9-]+#\d+)\]/g)].map((m) => m[1]);
}
