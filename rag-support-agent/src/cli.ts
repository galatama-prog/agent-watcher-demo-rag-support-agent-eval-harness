// Interactive CLI demo: ask questions, see cited answers or escalations.
// Usage: npm run demo   (type "quit" to exit)
// Non-interactive: node src/cli.ts "How do refunds work?"

import { createInterface } from "node:readline";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SupportAgent } from "./agent.ts";
import { loadCorpus } from "./corpus.ts";
import { AnswerLogger } from "./logger.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const docs = loadCorpus(join(root, "corpus"));
const agent = new SupportAgent(docs, {
  logger: new AnswerLogger(join(root, "logs", "answers.jsonl")),
});

function show(question: string): void {
  const result = agent.ask(question);
  if (result.kind === "answer") {
    console.log(`\nAnswer (confidence ${result.confidence.toFixed(2)}):`);
    console.log(result.answer);
    console.log("Sources:");
    for (const c of result.citations) {
      console.log(`  [${c.chunkId}] ${c.headingPath}`);
    }
  } else {
    console.log(`\nEscalated to a human (confidence ${result.confidence.toFixed(2)}).`);
    console.log(`Reason: ${result.reason}`);
    console.log(`Handoff: ${result.handoff.summary}`);
    console.log(`Queue: ${result.handoff.suggestedQueue}`);
  }
}

const argQuestion = process.argv.slice(2).join(" ").trim();
if (argQuestion) {
  show(argQuestion);
} else {
  console.log("Flowboard support agent demo. Ask a question, or type 'quit'.");
  console.log('Try: "How long do I have to request a refund?"');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const prompt = () =>
    rl.question("\n> ", (line) => {
      const q = line.trim();
      if (!q || q.toLowerCase() === "quit" || q.toLowerCase() === "exit") {
        rl.close();
        return;
      }
      show(q);
      prompt();
    });
  prompt();
}
