/**
 * Judge calibration: agreement rate and Cohen's kappa between judge
 * verdicts and human labels.
 *
 * Kappa corrects for chance agreement: kappa = (po - pe) / (1 - pe),
 * where po is observed agreement and pe is the agreement expected from
 * the two raters' marginal pass/fail rates.
 */

import type { CalibrationItem, CalibrationResult } from "./types.ts";
import type { LLMJudge } from "./judge.ts";

export function cohensKappa(confusion: { tp: number; fp: number; tn: number; fn: number }): number {
  const { tp, fp, tn, fn } = confusion;
  const n = tp + fp + tn + fn;
  if (n === 0) return 0;
  const po = (tp + tn) / n;
  const judgePass = (tp + fp) / n;
  const humanPass = (tp + fn) / n;
  const pe = judgePass * humanPass + (1 - judgePass) * (1 - humanPass);
  if (pe === 1) return po === 1 ? 1 : 0;
  return (po - pe) / (1 - pe);
}

export function calibrate(judge: LLMJudge, items: CalibrationItem[]): CalibrationResult {
  const confusion = { tp: 0, fp: 0, tn: 0, fn: 0 };
  const disagreements: CalibrationResult["disagreements"] = [];

  for (const item of items) {
    const verdict = judge.judge({
      input: "",
      output: item.output,
      expectedFacts: item.expectedFacts,
      requiresCitations: item.requiresCitations,
    });
    const judgeLabel = verdict.pass ? "pass" : "fail";
    if (item.humanLabel === "pass" && verdict.pass) confusion.tp++;
    else if (item.humanLabel === "fail" && verdict.pass) confusion.fp++;
    else if (item.humanLabel === "fail" && !verdict.pass) confusion.tn++;
    else confusion.fn++;

    if (judgeLabel !== item.humanLabel) {
      disagreements.push({
        id: item.id,
        humanLabel: item.humanLabel,
        judgeLabel,
        judgeScore: Number(verdict.score.toFixed(3)),
        note: item.note,
      });
    }
  }

  const agreement = items.length === 0 ? 0 : (confusion.tp + confusion.tn) / items.length;
  return {
    items: items.length,
    agreement,
    kappa: cohensKappa(confusion),
    confusion,
    disagreements,
  };
}
