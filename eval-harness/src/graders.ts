/**
 * Graders. Each grader is a pure function (case, output) -> GraderResult.
 * Graders declare applicability so the runner only applies relevant ones:
 * exact-match for classification, key-fact + citation for QA, schema for
 * any structured output, judge for QA answer quality.
 */

import type { EvalCase, GraderResult } from "./types.ts";
import { extractCitations, factCoverage, normalize } from "./text.ts";
import type { LLMJudge } from "./judge.ts";

export interface Grader {
  name: string;
  appliesTo(evalCase: EvalCase): boolean;
  grade(evalCase: EvalCase, output: unknown): GraderResult;
}

function outputText(output: unknown): string {
  if (typeof output === "string") return output;
  if (output && typeof output === "object") {
    const o = output as Record<string, unknown>;
    const parts: string[] = [];
    if (typeof o.answer === "string") parts.push(o.answer);
    if (Array.isArray(o.citations)) parts.push(o.citations.map((c) => `[${String(c)}]`).join(" "));
    if (typeof o.label === "string") parts.push(o.label);
    return parts.join(" ");
  }
  return String(output ?? "");
}

/** Exact match on the classification label (normalised). */
export const exactGrader: Grader = {
  name: "exact",
  appliesTo: (c) => c.expectedLabel !== undefined,
  grade(c, output) {
    const label =
      output && typeof output === "object" && typeof (output as Record<string, unknown>).label === "string"
        ? ((output as Record<string, unknown>).label as string)
        : outputText(output);
    const pass = normalize(label) === normalize(c.expectedLabel ?? "");
    return {
      grader: "exact",
      pass,
      score: pass ? 1 : 0,
      detail: pass ? `label "${label}" matches` : `label "${label}" != expected "${c.expectedLabel}"`,
    };
  },
};

/** All expected key facts must be present in the answer text. */
export const keyFactGrader: Grader = {
  name: "key-fact",
  appliesTo: (c) => (c.expectedFacts?.length ?? 0) > 0,
  grade(c, output) {
    const { missing, rate } = factCoverage(outputText(output), c.expectedFacts ?? []);
    return {
      grader: "key-fact",
      pass: missing.length === 0,
      score: rate,
      detail: missing.length === 0 ? "all key facts present" : `missing facts: ${missing.join("; ")}`,
    };
  },
};

/**
 * Citation check: every expected source must be cited, and no cited source
 * may be fabricated (outside the known-source registry when one is given).
 */
export function citationGrader(knownSources?: Set<string>): Grader {
  return {
    name: "citation",
    appliesTo: (c) => (c.expectedCitations?.length ?? 0) > 0,
    grade(c, output) {
      const cited = extractCitations(outputText(output));
      const expected = (c.expectedCitations ?? []).map((s) => s.toLowerCase());
      const missing = expected.filter((e) => !cited.includes(e));
      const fabricated = knownSources ? cited.filter((s) => !knownSources.has(s)) : [];
      const pass = missing.length === 0 && fabricated.length === 0;
      const score = expected.length === 0 ? 1 : (expected.length - missing.length) / expected.length;
      const bits: string[] = [];
      if (missing.length) bits.push(`missing citations: ${missing.join(", ")}`);
      if (fabricated.length) bits.push(`fabricated citations: ${fabricated.join(", ")}`);
      return { grader: "citation", pass, score: fabricated.length ? Math.min(score, 0.5) : score, detail: bits.join("; ") || "citations ok" };
    },
  };
}

export interface SchemaSpec {
  /** Required string fields that must be non-empty. */
  requiredStrings?: string[];
  /** Fields that must be arrays of strings (may be empty unless minItems set). */
  stringArrays?: Record<string, { minItems?: number }>;
  /** Fields whose value must be one of the allowed strings. */
  enums?: Record<string, string[]>;
}

/** Structural JSON-shape validation for system outputs. */
export function schemaGrader(spec: SchemaSpec): Grader {
  return {
    name: "schema",
    appliesTo: () => true,
    grade(_c, output) {
      const problems: string[] = [];
      if (!output || typeof output !== "object" || Array.isArray(output)) {
        return { grader: "schema", pass: false, score: 0, detail: "output is not an object" };
      }
      const o = output as Record<string, unknown>;
      let checks = 0;
      let ok = 0;
      for (const field of spec.requiredStrings ?? []) {
        checks++;
        if (typeof o[field] === "string" && (o[field] as string).trim().length > 0) ok++;
        else problems.push(`field "${field}" must be a non-empty string`);
      }
      for (const [field, rule] of Object.entries(spec.stringArrays ?? {})) {
        checks++;
        const v = o[field];
        if (Array.isArray(v) && v.every((x) => typeof x === "string") && v.length >= (rule.minItems ?? 0)) ok++;
        else problems.push(`field "${field}" must be a string array with >= ${rule.minItems ?? 0} items`);
      }
      for (const [field, allowed] of Object.entries(spec.enums ?? {})) {
        checks++;
        if (typeof o[field] === "string" && allowed.includes(o[field] as string)) ok++;
        else problems.push(`field "${field}" must be one of: ${allowed.join(", ")}`);
      }
      return {
        grader: "schema",
        pass: problems.length === 0,
        score: checks === 0 ? 1 : ok / checks,
        detail: problems.join("; ") || "schema ok",
      };
    },
  };
}

/** Wraps an LLMJudge as a grader for QA answer quality. */
export function judgeGrader(judge: LLMJudge): Grader {
  return {
    name: "judge",
    appliesTo: (c) => c.task === "qa",
    grade(c, output) {
      const verdict = judge.judge({
        input: c.input,
        output: outputText(output),
        expectedFacts: c.expectedFacts ?? [],
        requiresCitations: (c.expectedCitations?.length ?? 0) > 0,
      });
      return { grader: "judge", pass: verdict.pass, score: verdict.score, detail: verdict.rationale };
    },
  };
}
