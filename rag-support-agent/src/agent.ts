// The support agent: retrieve -> gate -> answer with citations, or
// escalate to a human with a handoff summary. Fails closed throughout:
// no evidence, weak evidence, or invalid citations all escalate.

import { chunkCorpus } from "./chunker.ts";
import { gate, DEFAULT_THRESHOLDS, type GateThresholds } from "./gate.ts";
import { extractCitations, MockLLM, type LLMAdapter } from "./llm.ts";
import { AnswerLogger } from "./logger.ts";
import { BM25Retriever, type Retriever } from "./retriever.ts";
import type {
  AgentResult,
  AnswerResult,
  Citation,
  EscalationResult,
  ScoredChunk,
  SourceDoc,
} from "./types.ts";

export interface AgentOptions {
  retriever?: Retriever;
  llm?: LLMAdapter;
  thresholds?: GateThresholds;
  logger?: AnswerLogger;
  topK?: number;
}

export class SupportAgent {
  private readonly retriever: Retriever;
  private readonly llm: LLMAdapter;
  private readonly thresholds: GateThresholds;
  private readonly logger: AnswerLogger;
  private readonly topK: number;
  private readonly vocab: Set<string>;

  constructor(docs: SourceDoc[], options: AgentOptions = {}) {
    const chunks = chunkCorpus(docs);
    this.vocab = new Set(chunks.flatMap((c) => c.terms));
    this.retriever = options.retriever ?? new BM25Retriever(chunks);
    this.llm = options.llm ?? new MockLLM();
    this.thresholds = options.thresholds ?? DEFAULT_THRESHOLDS;
    this.logger = options.logger ?? new AnswerLogger();
    this.topK = options.topK ?? 4;
  }

  ask(question: string): AgentResult {
    const retrieved = this.retriever.search(question, this.topK);
    const decision = gate(question, retrieved, this.thresholds, this.vocab);
    const result = decision.answer
      ? this.answer(question, retrieved, decision.confidence)
      : this.escalate(question, retrieved, decision.confidence, decision.reason);
    this.logger.log(result);
    return result;
  }

  private answer(
    question: string,
    retrieved: ScoredChunk[],
    confidence: number,
  ): AgentResult {
    const text = this.llm.complete(question, retrieved);
    const citedIds = extractCitations(text);
    const validIds = new Set(retrieved.map((r) => r.chunk.id));
    const invalid = citedIds.filter((id) => !validIds.has(id));

    // Citation validation: an answer must cite at least one retrieved
    // chunk and must not cite anything outside the retrieved set.
    if (citedIds.length === 0 || invalid.length > 0 || text.trim() === "") {
      return this.escalate(
        question,
        retrieved,
        confidence,
        invalid.length > 0
          ? `answer cited sources outside the retrieved set (${invalid.join(", ")})`
          : "answer produced no valid citations",
      );
    }

    const citations: Citation[] = [...new Set(citedIds)].map((id) => {
      const sc = retrieved.find((r) => r.chunk.id === id) as ScoredChunk;
      return {
        chunkId: id,
        docSlug: sc.chunk.docSlug,
        docTitle: sc.chunk.docTitle,
        headingPath: sc.chunk.headingPath,
      };
    });

    const result: AnswerResult = {
      kind: "answer",
      question,
      answer: text,
      citations,
      confidence,
      retrieved,
    };
    return result;
  }

  private escalate(
    question: string,
    retrieved: ScoredChunk[],
    confidence: number,
    reason: string,
  ): EscalationResult {
    const candidates = retrieved.slice(0, 3).map((r) => ({
      chunkId: r.chunk.id,
      docTitle: r.chunk.docTitle,
      score: Number(r.score.toFixed(3)),
    }));
    const candidateText =
      candidates.length > 0
        ? candidates.map((c) => `${c.docTitle} [${c.chunkId}] (score ${c.score})`).join("; ")
        : "none";
    return {
      kind: "escalation",
      question,
      reason,
      confidence,
      handoff: {
        summary:
          `Customer asked: "${question}". ` +
          `The agent did not answer because ${reason}. ` +
          `Closest help-center matches: ${candidateText}. ` +
          `A human agent should reply and consider adding this topic to the help center.`,
        suggestedQueue: "general-support",
        candidates,
      },
      retrieved,
    };
  }
}
