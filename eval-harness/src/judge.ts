/**
 * LLM-judge interface plus a deterministic offline mock judge.
 *
 * The mock judge is a real rubric scorer, not a constant: it scores fact
 * coverage, citation presence, answer format, and penalises evasive or
 * placeholder text. It exists so calibration and regression runs work
 * offline; a production deployment swaps in a model-backed judge behind
 * the same interface (see README).
 */

import { extractCitations, factCoverage } from "./text.ts";

export interface JudgeRequest {
  input: string;
  output: string;
  expectedFacts: string[];
  requiresCitations: boolean;
}

export interface JudgeVerdict {
  pass: boolean;
  /** 0..1 */
  score: number;
  rationale: string;
}

export interface LLMJudge {
  name: string;
  judge(request: JudgeRequest): JudgeVerdict;
}

const EVASIVE = ["as an ai", "i don't know", "i do not know", "cannot help", "lorem ipsum", "todo", "placeholder"];
const PASS_THRESHOLD = 0.6;

export class MockJudge implements LLMJudge {
  name = "mock-rubric-judge";

  judge(request: JudgeRequest): JudgeVerdict {
    const text = request.output ?? "";
    const reasons: string[] = [];

    // Fact coverage: the dominant signal (weight 0.55), with a per-missing-fact
    // penalty — a rubric judge should not pass answers that drop key facts.
    const { rate: factRate, missing } = factCoverage(text, request.expectedFacts);
    let score = 0.55 * factRate;
    if (missing.length) {
      score -= 0.15 * missing.length;
      reasons.push(`missing-fact penalty x${missing.length}`);
    }
    reasons.push(`facts ${(factRate * 100).toFixed(0)}%`);
    if (missing.length) reasons.push(`missing: ${missing.join("; ")}`);

    // Citations (weight 0.2 when required; free points otherwise).
    // When citations are required and none are present, the verdict is
    // capped below the pass threshold: uncited answers do not pass.
    let citationCap = 1;
    if (request.requiresCitations) {
      const cited = extractCitations(text);
      const citationScore = cited.length > 0 ? 1 : 0;
      score += 0.2 * citationScore;
      if (cited.length === 0) citationCap = 0.55;
      reasons.push(cited.length > 0 ? `citations: ${cited.join(", ")}` : "no citations (capped)");
    } else {
      score += 0.2;
    }

    // Format (weight 0.25): non-trivial length, sentence structure, no evasion.
    const words = text.trim().split(/\s+/).filter(Boolean).length;
    let format = 0;
    if (words >= 8) format += 0.5;
    if (/[.!?]/.test(text)) format += 0.25;
    const lower = text.toLowerCase();
    const evasive = EVASIVE.some((p) => lower.includes(p));
    if (!evasive) format += 0.25;
    else reasons.push("evasive/placeholder text");
    score += 0.25 * format;
    reasons.push(`format ${(format * 100).toFixed(0)}% (${words} words)`);

    score = Math.max(0, Math.min(citationCap, score));
    return { pass: score >= PASS_THRESHOLD, score, rationale: reasons.join("; ") };
  }
}
