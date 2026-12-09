// Eval runner: scores the agent against the labelled QA set.
// Metrics: retrieval hit@3, answer key-fact accuracy, citation rate,
// citation correctness, escalation precision/recall on out-of-scope.
// No network. Run: npm run eval

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SupportAgent } from "../src/agent.ts";
import { loadCorpus } from "../src/corpus.ts";

interface QaItem {
  question: string;
  scope: "in" | "out";
  expectedDoc?: string;
  keyFacts?: string[];
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const qa = JSON.parse(readFileSync(join(root, "eval", "qa.json"), "utf8")) as {
  items: QaItem[];
};
const agent = new SupportAgent(loadCorpus(join(root, "corpus")));

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ");

let inTotal = 0;
let hitAt3 = 0;
let answered = 0;
let factsTotal = 0;
let factsFound = 0;
let citationsPresent = 0;
let citationsCorrect = 0;
let outTotal = 0;
let outEscalated = 0;
let totalEscalations = 0;
const misses: string[] = [];

for (const item of qa.items) {
  const result = agent.ask(item.question);
  if (result.kind === "escalation") totalEscalations += 1;

  if (item.scope === "out") {
    outTotal += 1;
    if (result.kind === "escalation") outEscalated += 1;
    else misses.push(`OOS answered (should escalate): "${item.question}"`);
    continue;
  }

  inTotal += 1;
  const top3Docs = result.retrieved.slice(0, 3).map((r) => r.chunk.docSlug);
  if (item.expectedDoc && top3Docs.includes(item.expectedDoc)) hitAt3 += 1;
  else misses.push(`retrieval miss: "${item.question}" (top3: ${top3Docs.join(", ")})`);

  const facts = item.keyFacts ?? [];
  factsTotal += facts.length;

  if (result.kind === "answer") {
    answered += 1;
    const answerNorm = norm(result.answer);
    for (const fact of facts) {
      if (answerNorm.includes(norm(fact))) factsFound += 1;
      else misses.push(`missing fact "${fact}": "${item.question}"`);
    }
    if (result.citations.length > 0) citationsPresent += 1;
    if (
      item.expectedDoc &&
      result.citations.some((c) => c.docSlug === item.expectedDoc)
    ) {
      citationsCorrect += 1;
    } else {
      misses.push(`citation doc mismatch: "${item.question}"`);
    }
  } else {
    misses.push(`in-scope escalated: "${item.question}" (${result.reason})`);
  }
}

const pct = (n: number, d: number) => (d === 0 ? "n/a" : `${((n / d) * 100).toFixed(1)}%`);

console.log("=== RAG support agent eval ===");
console.log(`QA set: ${qa.items.length} questions (${inTotal} in-scope, ${outTotal} out-of-scope)`);
console.log(`Retrieval hit@3 (expected doc in top 3):        ${hitAt3}/${inTotal} = ${pct(hitAt3, inTotal)}`);
console.log(`In-scope answered (not escalated):              ${answered}/${inTotal} = ${pct(answered, inTotal)}`);
console.log(`Answer key-fact accuracy (facts found/total):   ${factsFound}/${factsTotal} = ${pct(factsFound, factsTotal)}`);
console.log(`Citation rate (answers with >=1 citation):      ${citationsPresent}/${answered} = ${pct(citationsPresent, answered)}`);
console.log(`Citation correctness (cites expected doc):      ${citationsCorrect}/${answered} = ${pct(citationsCorrect, answered)}`);
console.log(`Escalation recall on out-of-scope:              ${outEscalated}/${outTotal} = ${pct(outEscalated, outTotal)}`);
console.log(`Escalation precision (OOS / all escalations):   ${outEscalated}/${totalEscalations} = ${pct(outEscalated, totalEscalations)}`);

if (misses.length > 0) {
  console.log("\nMisses:");
  for (const m of misses) console.log(`  - ${m}`);
}
