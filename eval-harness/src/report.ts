/**
 * Report generation: one structured JSON report plus a human-readable
 * markdown rendering of the same facts.
 */

import type { CalibrationResult, RunResult } from "./types.ts";
import type { DiffResult } from "./diff.ts";

export interface FullReport {
  generatedAt: string;
  calibration: CalibrationResult | null;
  runs: RunResult[];
  diff: DiffResult | null;
}

export function buildReport(calibration: CalibrationResult | null, runs: RunResult[], diff: DiffResult | null): FullReport {
  return { generatedAt: new Date().toISOString(), calibration, runs, diff };
}

function pct(x: number): string {
  return `${(x * 100).toFixed(1)}%`;
}

export function renderMarkdown(report: FullReport): string {
  const lines: string[] = [];
  lines.push("# Eval report");
  lines.push("");
  lines.push(`Generated: ${report.generatedAt}`);
  lines.push("");

  if (report.calibration) {
    const c = report.calibration;
    lines.push("## Judge calibration (judge vs human labels)");
    lines.push("");
    lines.push(`- Items: ${c.items}`);
    lines.push(`- Agreement: ${pct(c.agreement)}`);
    lines.push(`- Cohen's kappa: ${c.kappa.toFixed(3)}`);
    lines.push(`- Confusion (tp/fp/tn/fn): ${c.confusion.tp}/${c.confusion.fp}/${c.confusion.tn}/${c.confusion.fn}`);
    if (c.disagreements.length) {
      lines.push("");
      lines.push("| Item | Human | Judge | Judge score | Note |");
      lines.push("|---|---|---|---|---|");
      for (const d of c.disagreements) {
        lines.push(`| ${d.id} | ${d.humanLabel} | ${d.judgeLabel} | ${d.judgeScore} | ${d.note} |`);
      }
    }
    lines.push("");
  }

  for (const run of report.runs) {
    lines.push(`## Run: ${run.systemName}`);
    lines.push("");
    lines.push(`- Cases: ${run.cases.length}`);
    lines.push(`- Pass rate: ${pct(run.passRate)}`);
    lines.push(`- Mean score: ${run.meanScore.toFixed(3)}`);
    lines.push("");
    lines.push("| Grader | Passed | Total | Rate |");
    lines.push("|---|---|---|---|");
    for (const [name, s] of Object.entries(run.graderSummary)) {
      lines.push(`| ${name} | ${s.passed} | ${s.total} | ${pct(s.rate)} |`);
    }
    const failed = run.cases.filter((c) => !c.pass);
    if (failed.length) {
      lines.push("");
      lines.push("Failed cases:");
      for (const f of failed) {
        const bad = f.graders.filter((g) => !g.pass).map((g) => `${g.grader} (${g.detail})`).join("; ");
        lines.push(`- ${f.caseId} [${f.tags.join(", ")}]: ${bad}`);
      }
    }
    lines.push("");
  }

  if (report.diff) {
    const d = report.diff;
    lines.push(`## Regression diff: ${d.baseName} -> ${d.candidateName}`);
    lines.push("");
    lines.push(`- Regressions: ${d.regressions.length}`);
    lines.push(`- Improvements: ${d.improvements.length}`);
    lines.push(`- Unchanged pass: ${d.unchangedPass}`);
    lines.push(`- Unchanged fail: ${d.unchangedFail}`);
    lines.push("");
    if (d.regressions.length) {
      lines.push("### Regressions");
      lines.push("");
      lines.push("| Case | Tags | Score base -> candidate | Flipped graders |");
      lines.push("|---|---|---|---|");
      for (const r of d.regressions) {
        lines.push(`| ${r.caseId} | ${r.tags.join(", ")} | ${r.baseScore} -> ${r.candidateScore} | ${r.flippedGraders.join("; ")} |`);
      }
      lines.push("");
    }
    if (d.improvements.length) {
      lines.push("### Improvements");
      lines.push("");
      lines.push("| Case | Tags | Score base -> candidate | Flipped graders |");
      lines.push("|---|---|---|---|");
      for (const r of d.improvements) {
        lines.push(`| ${r.caseId} | ${r.tags.join(", ")} | ${r.baseScore} -> ${r.candidateScore} | ${r.flippedGraders.join("; ")} |`);
      }
      lines.push("");
    }
    lines.push("### Per-tag breakdown");
    lines.push("");
    lines.push("| Tag | Cases | Regressions | Improvements |");
    lines.push("|---|---|---|---|");
    for (const [tag, s] of Object.entries(d.perTag).sort()) {
      lines.push(`| ${tag} | ${s.total} | ${s.regressions} | ${s.improvements} |`);
    }
    lines.push("");
  }

  return lines.join("\n");
}
