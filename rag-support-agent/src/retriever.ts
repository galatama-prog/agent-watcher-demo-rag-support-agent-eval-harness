// Pluggable retrieval. The agent depends on the Retriever interface only.
//
// Default: BM25 lexical retrieval (no keys, no network).
//
// To plug in a real embedding model, implement Embedder with your provider
// call (e.g. an embeddings API or a local model) and pass an
// EmbeddingRetriever to the agent instead of BM25Retriever:
//
//   const retriever = new EmbeddingRetriever(chunks, myEmbedder);
//   const agent = new SupportAgent(docs, { retriever });
//
// HashingEmbedder below is a deterministic offline stand-in so the
// embedding path is testable without any API key. It is NOT a semantic
// model; swap it for a real one in production.

import { BM25Index } from "./bm25.ts";
import { tokenize } from "./tokenize.ts";
import type { Chunk, ScoredChunk } from "./types.ts";

export interface Retriever {
  search(query: string, k: number): ScoredChunk[];
}

export class BM25Retriever implements Retriever {
  private readonly index: BM25Index;
  constructor(chunks: Chunk[]) {
    this.index = new BM25Index(chunks);
  }
  search(query: string, k: number): ScoredChunk[] {
    return this.index.search(query, k);
  }
}

export interface Embedder {
  embed(text: string): number[];
}

/** Deterministic bag-of-words hashing embedder (offline demo/test only). */
export class HashingEmbedder implements Embedder {
  private readonly dim: number;
  constructor(dim = 256) {
    this.dim = dim;
  }
  embed(text: string): number[] {
    const vec = new Array<number>(this.dim).fill(0);
    for (const term of tokenize(text)) {
      let h = 2166136261;
      for (let i = 0; i < term.length; i++) {
        h ^= term.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      vec[Math.abs(h) % this.dim] += 1;
    }
    const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
    return vec.map((v) => v / norm);
  }
}

export class EmbeddingRetriever implements Retriever {
  private readonly chunks: Chunk[];
  private readonly embedder: Embedder;
  private readonly vectors: number[][];

  constructor(chunks: Chunk[], embedder: Embedder) {
    this.chunks = chunks;
    this.embedder = embedder;
    this.vectors = chunks.map((c) => embedder.embed(`${c.headingPath} ${c.text}`));
  }

  search(query: string, k: number): ScoredChunk[] {
    const q = this.embedder.embed(query);
    const scored = this.chunks.map((chunk, i) => {
      const v = this.vectors[i];
      let dot = 0;
      for (let j = 0; j < q.length; j++) dot += q[j] * v[j];
      return { chunk, score: dot };
    });
    return scored
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  }
}
