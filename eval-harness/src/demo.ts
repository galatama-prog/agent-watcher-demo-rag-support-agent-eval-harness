/**
 * Demo CLI: calibrates the mock judge against human labels, runs the
 * labelled case set against system v1 and v2, diffs the runs, and
 * prints the report summary. Writes reports/report.json and
 * reports/report.md.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CalibrationItem, EvalCase } from "./types.ts";
import { MockJudge } from "./judge.ts";
import { calibrate } from "./calibration.ts";
import { citationGrader, exactGrader, judgeGrader, keyFactGrader, schemaGrader, type Grader } from "./graders.ts";
import { runEval } from "./runner.ts";
import { diffRuns } from "./diff.ts";
import { buildReport, renderMarkdown } from "./report.ts";
import { KNOWN_SOURCES, LABELS, systemV1, systemV2 } from "./demo-systems.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cases = JSON.parse(readFileSync(join(root, "data", "cases.json"), "utf8")) as EvalCase[];
const calibrationItems = JSON.parse(readFileSync(join(root, "data", "calibration.json"), "utf8")) as CalibrationItem[];

const judge = new MockJudge();
const calibration = calibrate(judge, calibrationItems);

const qaSchema: Grader = {
  ...schemaGrader({ requiredStrings: ["answer"], stringArrays: { citations: {} } }),
  appliesTo: (c) => c.task === "qa",
};
const classifySchema: Grader = {
  ...schemaGrader({ enums: { label: LABELS } }),
  appliesTo: (c) => c.task === "classify",
};

const graders: Grader[] = [exactGrader, keyFactGrader, citationGrader(KNOWN_SOURCES), qaSchema, classifySchema, judgeGrader(judge)];

const runV1 = runEval("support-bot-v1", systemV1, cases, graders);
const runV2 = runEval("support-bot-v2", systemV2, cases, graders);
const diff = diffRuns(runV1, runV2);
const report = buildReport(calibration, [runV1, runV2], diff);

mkdirSync(join(root, "reports"), { recursive: true });
writeFileSync(join(root, "reports", "report.json"), JSON.stringify(report, null, 2));
writeFileSync(join(root, "reports", "report.md"), renderMarkdown(report));

function pct(x: number): string {
  return `${(x * 100).toFixed(1)}%`;
}

console.log("=== Judge calibration (mock judge vs human labels) ===");
console.log(`Items: ${calibration.items}  Agreement: ${pct(calibration.agreement)}  Cohen's kappa: ${calibration.kappa.toFixed(3)}`);
console.log(`Confusion tp/fp/tn/fn: ${calibration.confusion.tp}/${calibration.confusion.fp}/${calibration.confusion.tn}/${calibration.confusion.fn}`);
for (const d of calibration.disagreements) {
  console.log(`  disagree ${d.id}: human=${d.humanLabel} judge=${d.judgeLabel} (score ${d.judgeScore}) — ${d.note}`);
}
console.log("");
for (const run of [runV1, runV2]) {
  console.log(`=== ${run.systemName}: pass rate ${pct(run.passRate)}, mean score ${run.meanScore.toFixed(3)} ===`);
  for (const [name, s] of Object.entries(run.graderSummary)) {
    console.log(`  ${name}: ${s.passed}/${s.total} (${pct(s.rate)})`);
  }
}
console.log("");
console.log(`=== Regression diff v1 -> v2 ===`);
console.log(`Regressions: ${diff.regressions.length}  Improvements: ${diff.improvements.length}  Unchanged pass: ${diff.unchangedPass}  Unchanged fail: ${diff.unchangedFail}`);
for (const r of diff.regressions) {
  console.log(`  REGRESSION ${r.caseId} [${r.tags.join(", ")}] score ${r.baseScore} -> ${r.candidateScore}; flipped: ${r.flippedGraders.join("; ")}`);
}
for (const r of diff.improvements) {
  console.log(`  IMPROVEMENT ${r.caseId} [${r.tags.join(", ")}] score ${r.baseScore} -> ${r.candidateScore}; flipped: ${r.flippedGraders.join("; ")}`);
}
console.log("");
console.log("Full reports written to reports/report.md and reports/report.json");
