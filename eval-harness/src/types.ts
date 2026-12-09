/**
 * Core types for the eval harness.
 *
 * A labelled case describes one input plus everything a grader needs to
 * judge an output: expected key facts, expected citation sources, an
 * expected classification label, and tags for per-tag breakdowns.
 */

export interface EvalCase {
  id: string;
  task: "qa" | "classify";
  input: string;
  /** Substrings (normalised) that a correct answer must contain. QA cases. */
  expectedFacts?: string[];
  /** Source ids a correct answer must cite. QA cases. */
  expectedCitations?: string[];
  /** The single correct label. Classification cases. */
  expectedLabel?: string;
  tags: string[];
}

/** A system under test: maps an input string to an output (any JSON-ish value). */
export type SystemUnderTest = (input: string, evalCase: EvalCase) => unknown;

export interface GraderResult {
  grader: string;
  pass: boolean;
  /** 0..1 */
  score: number;
  detail: string;
}

export interface CaseResult {
  caseId: string;
  task: string;
  tags: string[];
  output: unknown;
  graders: GraderResult[];
  /** True only when every applicable grader passes. */
  pass: boolean;
  /** Mean of grader scores, 0..1. */
  score: number;
}

export interface RunResult {
  systemName: string;
  cases: CaseResult[];
  /** Per-grader pass counts across the cases that grader applied to. */
  graderSummary: Record<string, { passed: number; total: number; rate: number }>;
  passRate: number;
  meanScore: number;
}

/** One calibration item: an output a human already judged. */
export interface CalibrationItem {
  id: string;
  /** The output being judged (answer text, or a classification label string). */
  output: string;
  expectedFacts: string[];
  /** True when the output is required to carry citations like [doc-id]. */
  requiresCitations: boolean;
  humanLabel: "pass" | "fail";
  note: string;
}

export interface CalibrationResult {
  items: number;
  agreement: number;
  kappa: number;
  confusion: { tp: number; fp: number; tn: number; fn: number };
  disagreements: { id: string; humanLabel: string; judgeLabel: string; judgeScore: number; note: string }[];
}
