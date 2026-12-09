import { test } from "node:test";
import assert from "node:assert/strict";
import type { EvalCase } from "../src/types.ts";
import { citationGrader, exactGrader, keyFactGrader, schemaGrader } from "../src/graders.ts";
import { MockJudge } from "../src/judge.ts";
import { calibrate, cohensKappa } from "../src/calibration.ts";
import { diffRuns } from "../src/diff.ts";
import { runEval } from "../src/runner.ts";
import { buildReport, renderMarkdown } from "../src/report.ts";

const qaCase: EvalCase = {
  id: "t-qa",
  task: "qa",
  input: "How long for a refund?",
  expectedFacts: ["30 days", "original payment method"],
  expectedCitations: ["refunds"],
  tags: ["billing"],
};

test("exact grader matches labels after normalisation", () => {
  const c: EvalCase = { id: "t-cls", task: "classify", input: "x", expectedLabel: "billing", tags: [] };
  assert.equal(exactGrader.grade(c, { label: "Billing" }).pass, true);
  assert.equal(exactGrader.grade(c, { label: "technical" }).pass, false);
});

test("key-fact grader requires every fact and reports missing ones", () => {
  const ok = keyFactGrader.grade(qaCase, { answer: "Within 30 days, back to your original payment method.", citations: ["refunds"] });
  assert.equal(ok.pass, true);
  const bad = keyFactGrader.grade(qaCase, { answer: "Within 30 days.", citations: [] });
  assert.equal(bad.pass, false);
  assert.match(bad.detail, /original payment method/);
});

test("citation grader catches missing and fabricated citations", () => {
  const grader = citationGrader(new Set(["refunds"]));
  assert.equal(grader.grade(qaCase, { answer: "Answer [refunds]", citations: [] }).pass, true);
  assert.equal(grader.grade(qaCase, { answer: "Answer without sources", citations: [] }).pass, false);
  const fab = grader.grade(qaCase, { answer: "Answer [refunds] [made-up-doc]", citations: [] });
  assert.equal(fab.pass, false);
  assert.match(fab.detail, /fabricated/);
});

test("schema grader validates shape, arrays and enums", () => {
  const grader = schemaGrader({ requiredStrings: ["answer"], stringArrays: { citations: { minItems: 1 } }, enums: { label: ["a", "b"] } });
  assert.equal(grader.grade(qaCase, { answer: "hi", citations: ["x"], label: "a" }).pass, true);
  assert.equal(grader.grade(qaCase, { answer: "", citations: ["x"], label: "a" }).pass, false);
  assert.equal(grader.grade(qaCase, { answer: "hi", citations: [], label: "a" }).pass, false);
  assert.equal(grader.grade(qaCase, { answer: "hi", citations: ["x"], label: "z" }).pass, false);
  assert.equal(grader.grade(qaCase, "not an object").pass, false);
});

test("mock judge scores substance, not constants", () => {
  const judge = new MockJudge();
  const good = judge.judge({ input: "q", output: "Refunds are available within 30 days to your original payment method. [refunds]", expectedFacts: ["30 days", "original payment method"], requiresCitations: true });
  const bad = judge.judge({ input: "q", output: "As an AI, I don't know.", expectedFacts: ["30 days", "original payment method"], requiresCitations: true });
  assert.equal(good.pass, true);
  assert.equal(bad.pass, false);
  assert.ok(good.score > bad.score);
});

test("cohens kappa matches a hand-computed example", () => {
  // po = 0.7, marginals 0.5/0.5 -> pe = 0.5 -> kappa = 0.4
  const k = cohensKappa({ tp: 20, fp: 5, tn: 15, fn: 10 });
  assert.ok(Math.abs(k - 0.4) < 1e-9, `kappa ${k}`);
  assert.equal(cohensKappa({ tp: 10, fp: 0, tn: 10, fn: 0 }), 1);
});

test("calibration reports agreement, kappa and disagreements", () => {
  const judge = new MockJudge();
  const result = calibrate(judge, [
    { id: "a", output: "Within 30 days to your original payment method. [refunds]", expectedFacts: ["30 days", "original payment method"], requiresCitations: true, humanLabel: "pass", note: "" },
    { id: "b", output: "No idea.", expectedFacts: ["30 days"], requiresCitations: true, humanLabel: "fail", note: "" },
    { id: "c", output: "Ask within a month and we send it back to the card you paid with. [refunds]", expectedFacts: ["30 days", "original payment method"], requiresCitations: true, humanLabel: "pass", note: "paraphrase" },
  ]);
  assert.equal(result.items, 3);
  assert.ok(result.agreement >= 2 / 3);
  assert.ok(result.disagreements.some((d) => d.id === "c"));
});

test("runner grades cases and summarises per grader", () => {
  const run = runEval("toy", () => ({ answer: "Within 30 days to your original payment method.", citations: ["refunds"] }), [qaCase], [keyFactGrader, citationGrader(new Set(["refunds"]))]);
  assert.equal(run.passRate, 1);
  assert.equal(run.graderSummary["key-fact"].passed, 1);
  assert.equal(run.graderSummary["citation"].total, 1);
});

test("runner survives a crashing grader and records it as a failed grade", () => {
  const crashing = {
    name: "crashing",
    appliesTo: () => true,
    grade: () => {
      throw new Error("boom");
    },
  };
  const run = runEval("toy", () => ({ answer: "Within 30 days to your original payment method.", citations: ["refunds"] }), [qaCase], [keyFactGrader, crashing]);
  assert.equal(run.cases.length, 1);
  assert.equal(run.cases[0].pass, false);
  const crashed = run.cases[0].graders.find((g) => g.grader === "crashing");
  assert.ok(crashed && !crashed.pass && crashed.detail.includes("boom"));
  assert.equal(run.graderSummary["key-fact"].passed, 1); // other graders still ran
});

test("diff classifies regressions and improvements with flipped graders", () => {
  const graders = [keyFactGrader, citationGrader(new Set(["refunds"]))];
  const base = runEval("base", () => ({ answer: "Within 30 days to your original payment method.", citations: ["refunds"] }), [qaCase], graders);
  const candidate = runEval("cand", () => ({ answer: "Within 30 days to your original payment method.", citations: [] }), [qaCase], graders);
  const diff = diffRuns(base, candidate);
  assert.equal(diff.regressions.length, 1);
  assert.equal(diff.regressions[0].caseId, "t-qa");
  assert.ok(diff.regressions[0].flippedGraders.some((f) => f.startsWith("citation")));
  assert.equal(diff.perTag["billing"].regressions, 1);
  const back = diffRuns(candidate, base);
  assert.equal(back.improvements.length, 1);
});

test("report renders calibration, runs and diff in markdown", () => {
  const graders = [keyFactGrader];
  const run = runEval("toy", () => ({ answer: "Within 30 days to your original payment method.", citations: [] }), [qaCase], graders);
  const md = renderMarkdown(buildReport(null, [run], diffRuns(run, run)));
  assert.match(md, /# Eval report/);
  assert.match(md, /Run: toy/);
  assert.match(md, /Regression diff/);
  assert.match(md, /Per-tag breakdown/);
});
