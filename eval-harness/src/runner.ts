/**
 * The runner: executes a system under test over labelled cases and grades
 * every output with every applicable grader.
 */

import type { CaseResult, EvalCase, RunResult, SystemUnderTest } from "./types.ts";
import type { Grader } from "./graders.ts";

export function runEval(systemName: string, system: SystemUnderTest, cases: EvalCase[], graders: Grader[]): RunResult {
  const caseResults: CaseResult[] = cases.map((evalCase) => {
    let output: unknown;
    try {
      output = system(evalCase.input, evalCase);
    } catch (err) {
      output = { error: err instanceof Error ? err.message : String(err) };
    }
    const results = graders.filter((g) => g.appliesTo(evalCase)).map((g) => {
      // A crashing grader must fail its case loudly in the report, not
      // abort the whole run and lose every other case's results.
      try {
        return g.grade(evalCase, output);
      } catch (err) {
        return {
          grader: g.name,
          pass: false,
          score: 0,
          detail: `grader threw: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    });
    const pass = results.length > 0 && results.every((r) => r.pass);
    const score = results.length === 0 ? 0 : results.reduce((s, r) => s + r.score, 0) / results.length;
    return { caseId: evalCase.id, task: evalCase.task, tags: evalCase.tags, output, graders: results, pass, score };
  });

  const graderSummary: RunResult["graderSummary"] = {};
  for (const cr of caseResults) {
    for (const g of cr.graders) {
      graderSummary[g.grader] ??= { passed: 0, total: 0, rate: 0 };
      graderSummary[g.grader].total++;
      if (g.pass) graderSummary[g.grader].passed++;
    }
  }
  for (const s of Object.values(graderSummary)) s.rate = s.total === 0 ? 0 : s.passed / s.total;

  return {
    systemName,
    cases: caseResults,
    graderSummary,
    passRate: caseResults.length === 0 ? 0 : caseResults.filter((c) => c.pass).length / caseResults.length,
    meanScore: caseResults.length === 0 ? 0 : caseResults.reduce((s, c) => s + c.score, 0) / caseResults.length,
  };
}
