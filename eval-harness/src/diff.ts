/**
 * Regression diffing between two runs of (usually) two system variants
 * over the same case set.
 */

import type { RunResult } from "./types.ts";

export type ChangeKind = "regression" | "improvement" | "unchanged-pass" | "unchanged-fail";

export interface CaseDiff {
  caseId: string;
  tags: string[];
  kind: ChangeKind;
  baseScore: number;
  candidateScore: number;
  scoreDelta: number;
  /** Graders whose pass/fail flipped, e.g. "citation: pass -> fail". */
  flippedGraders: string[];
}

export interface DiffResult {
  baseName: string;
  candidateName: string;
  regressions: CaseDiff[];
  improvements: CaseDiff[];
  unchangedPass: number;
  unchangedFail: number;
  perTag: Record<string, { regressions: number; improvements: number; total: number }>;
}

export function diffRuns(base: RunResult, candidate: RunResult): DiffResult {
  const candidateById = new Map(candidate.cases.map((c) => [c.caseId, c]));
  const regressions: CaseDiff[] = [];
  const improvements: CaseDiff[] = [];
  let unchangedPass = 0;
  let unchangedFail = 0;
  const perTag: DiffResult["perTag"] = {};

  for (const b of base.cases) {
    const c = candidateById.get(b.caseId);
    if (!c) continue;
    const flippedGraders: string[] = [];
    const candidateGraders = new Map(c.graders.map((g) => [g.grader, g]));
    for (const bg of b.graders) {
      const cg = candidateGraders.get(bg.grader);
      if (cg && cg.pass !== bg.pass) {
        flippedGraders.push(`${bg.grader}: ${bg.pass ? "pass" : "fail"} -> ${cg.pass ? "pass" : "fail"}`);
      }
    }
    let kind: ChangeKind;
    if (b.pass && !c.pass) kind = "regression";
    else if (!b.pass && c.pass) kind = "improvement";
    else if (b.pass && c.pass) kind = "unchanged-pass";
    else kind = "unchanged-fail";

    const diff: CaseDiff = {
      caseId: b.caseId,
      tags: b.tags,
      kind,
      baseScore: Number(b.score.toFixed(3)),
      candidateScore: Number(c.score.toFixed(3)),
      scoreDelta: Number((c.score - b.score).toFixed(3)),
      flippedGraders,
    };
    if (kind === "regression") regressions.push(diff);
    else if (kind === "improvement") improvements.push(diff);
    else if (kind === "unchanged-pass") unchangedPass++;
    else unchangedFail++;

    for (const tag of b.tags) {
      perTag[tag] ??= { regressions: 0, improvements: 0, total: 0 };
      perTag[tag].total++;
      if (kind === "regression") perTag[tag].regressions++;
      if (kind === "improvement") perTag[tag].improvements++;
    }
  }

  return { baseName: base.systemName, candidateName: candidate.systemName, regressions, improvements, unchangedPass, unchangedFail, perTag };
}
