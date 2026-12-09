// Answer/escalation logging. Every decision is recorded so support leads
// can audit what the agent answered, what it escalated, and why.

import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { AgentResult } from "./types.ts";

export interface LogEntry {
  at: string;
  question: string;
  kind: "answer" | "escalation";
  confidence: number;
  citations: string[];
  reason?: string;
  topChunkId?: string;
  topScore?: number;
}

export class AnswerLogger {
  private readonly filePath?: string;
  readonly entries: LogEntry[] = [];

  constructor(filePath?: string) {
    this.filePath = filePath;
    if (filePath) mkdirSync(dirname(filePath), { recursive: true });
  }

  log(result: AgentResult): LogEntry {
    const entry: LogEntry = {
      at: new Date().toISOString(),
      question: result.question,
      kind: result.kind,
      confidence: Number(result.confidence.toFixed(3)),
      citations:
        result.kind === "answer" ? result.citations.map((c) => c.chunkId) : [],
      reason: result.kind === "escalation" ? result.reason : undefined,
      topChunkId: result.retrieved[0]?.chunk.id,
      topScore: result.retrieved[0]
        ? Number(result.retrieved[0].score.toFixed(3))
        : undefined,
    };
    this.entries.push(entry);
    if (this.filePath) {
      appendFileSync(this.filePath, JSON.stringify(entry) + "\n", "utf8");
    }
    return entry;
  }
}
