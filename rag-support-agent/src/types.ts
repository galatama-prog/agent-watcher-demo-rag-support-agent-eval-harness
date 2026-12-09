// Shared types for the RAG support agent.

export interface SourceDoc {
  /** Stable slug derived from the corpus filename, e.g. "refunds". */
  slug: string;
  /** Document title (first H1). */
  title: string;
  /** Raw markdown text. */
  text: string;
}

export interface Chunk {
  /** Citation id, e.g. "refunds#2". */
  id: string;
  docSlug: string;
  docTitle: string;
  /** Heading path the chunk sits under, e.g. "Refund Policy > Annual plan refunds". */
  headingPath: string;
  text: string;
  /** Tokenised content terms (stopwords removed). */
  terms: string[];
}

export interface ScoredChunk {
  chunk: Chunk;
  score: number;
}

export interface Citation {
  chunkId: string;
  docSlug: string;
  docTitle: string;
  headingPath: string;
}

export interface AnswerResult {
  kind: "answer";
  question: string;
  answer: string;
  citations: Citation[];
  /** 0..1 confidence from the gate. */
  confidence: number;
  retrieved: ScoredChunk[];
}

export interface EscalationResult {
  kind: "escalation";
  question: string;
  reason: string;
  confidence: number;
  /** Human handoff summary: what was asked, what was found, suggested queue. */
  handoff: {
    summary: string;
    suggestedQueue: string;
    candidates: { chunkId: string; docTitle: string; score: number }[];
  };
  retrieved: ScoredChunk[];
}

export type AgentResult = AnswerResult | EscalationResult;
