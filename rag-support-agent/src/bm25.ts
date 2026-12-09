// BM25 lexical retrieval, implemented from scratch (no dependencies).
// Standard Robertson/Spärck Jones formulation with k1=1.5, b=0.75.

import { tokenize } from "./tokenize.ts";
import type { Chunk, ScoredChunk } from "./types.ts";

export class BM25Index {
  private readonly chunks: Chunk[];
  private readonly docFreq = new Map<string, number>();
  private readonly termFreqs: Map<string, number>[] = [];
  private readonly avgLen: number;
  private readonly k1 = 1.5;
  private readonly b = 0.75;

  constructor(chunks: Chunk[]) {
    this.chunks = chunks;
    let totalLen = 0;
    for (const chunk of chunks) {
      const tf = new Map<string, number>();
      for (const term of chunk.terms) tf.set(term, (tf.get(term) ?? 0) + 1);
      this.termFreqs.push(tf);
      totalLen += chunk.terms.length;
      for (const term of tf.keys()) {
        this.docFreq.set(term, (this.docFreq.get(term) ?? 0) + 1);
      }
    }
    this.avgLen = chunks.length ? totalLen / chunks.length : 0;
  }

  private idf(term: string): number {
    const n = this.chunks.length;
    const df = this.docFreq.get(term) ?? 0;
    // +1 smoothing keeps idf positive for terms in >half the corpus.
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }

  search(query: string, k: number): ScoredChunk[] {
    const queryTerms = [...new Set(tokenize(query))];
    if (queryTerms.length === 0) return [];
    const scored: ScoredChunk[] = [];
    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i];
      const tf = this.termFreqs[i];
      const len = chunk.terms.length;
      let score = 0;
      for (const term of queryTerms) {
        const f = tf.get(term) ?? 0;
        if (f === 0) continue;
        const denom = f + this.k1 * (1 - this.b + (this.b * len) / this.avgLen);
        score += this.idf(term) * ((f * (this.k1 + 1)) / denom);
      }
      if (score > 0) scored.push({ chunk, score });
    }
    return scored.sort((a, b2) => b2.score - a.score).slice(0, k);
  }
}
