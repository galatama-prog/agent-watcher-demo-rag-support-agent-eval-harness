import { test } from "node:test";
import assert from "node:assert/strict";
import { chunkDoc } from "../src/chunker.ts";
import { BM25Index } from "../src/bm25.ts";
import { coverage, gate } from "../src/gate.ts";
import { composeExtractiveAnswer, extractCitations } from "../src/llm.ts";
import { EmbeddingRetriever, HashingEmbedder } from "../src/retriever.ts";
import { SupportAgent } from "../src/agent.ts";
import { AnswerLogger } from "../src/logger.ts";
import type { SourceDoc } from "../src/types.ts";

const doc: SourceDoc = {
  slug: "refunds",
  title: "Refund Policy",
  text: [
    "# Refund Policy",
    "",
    "You can request a full refund within 14 days of your first payment.",
    "",
    "## Annual plans",
    "",
    "Annual plans follow the same 14-day window from the first payment.",
  ].join("\n"),
};

test("chunker keeps heading paths and citation ids", () => {
  const chunks = chunkDoc(doc);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].id, "refunds#1");
  assert.equal(chunks[0].headingPath, "Refund Policy");
  assert.equal(chunks[1].headingPath, "Refund Policy > Annual plans");
  assert.ok(chunks[0].terms.includes("refund"));
});

test("chunker bounds chunk size", () => {
  const long: SourceDoc = {
    slug: "long",
    title: "Long",
    text: `# Long\n\n${"Sentence about billing cycles and invoices. ".repeat(60)}`,
  };
  for (const chunk of chunkDoc(long)) {
    assert.ok(chunk.text.length <= 720, `chunk too long: ${chunk.text.length}`);
  }
});

test("BM25 ranks the on-topic chunk first", () => {
  const docs: SourceDoc[] = [
    doc,
    {
      slug: "webhooks",
      title: "Webhooks",
      text: "# Webhooks\n\nVerify the HMAC signature header on every delivery.",
    },
  ];
  const chunks = docs.flatMap(chunkDoc);
  const index = new BM25Index(chunks);
  const results = index.search("refund within how many days", 2);
  assert.equal(results[0].chunk.docSlug, "refunds");
  assert.ok(results[0].score > 0);
});

test("gate escalates out-of-scope questions", () => {
  const chunks = chunkDoc(doc);
  const index = new BM25Index(chunks);
  const retrieved = index.search("What is the weather in Jakarta?", 3);
  const decision = gate("What is the weather in Jakarta?", retrieved);
  assert.equal(decision.answer, false);
});

test("gate answers when coverage and confidence are sufficient", () => {
  const chunks = chunkDoc(doc);
  const index = new BM25Index(chunks);
  const q = "refund within 14 days of first payment";
  const retrieved = index.search(q, 3);
  assert.ok(coverage(q, retrieved) >= 0.34);
  assert.equal(gate(q, retrieved).answer, true);
});

test("extractive answers carry citations that parse back", () => {
  const chunks = chunkDoc(doc);
  const index = new BM25Index(chunks);
  const retrieved = index.search("refund 14 days", 2);
  const answer = composeExtractiveAnswer("refund 14 days", retrieved);
  assert.ok(answer.includes("14 days"));
  const cited = extractCitations(answer);
  assert.ok(cited.length >= 1);
  assert.ok(cited.every((id) => id.startsWith("refunds#")));
});

test("agent escalates when the LLM fabricates a citation", () => {
  const logger = new AnswerLogger();
  const agent = new SupportAgent([doc], {
    logger,
    llm: {
      complete: () => "Refunds take 14 days [nonexistent#9].",
    },
  });
  const result = agent.ask("refund within 14 days of first payment");
  assert.equal(result.kind, "escalation");
  if (result.kind === "escalation") {
    assert.match(result.reason, /outside the retrieved set/);
    assert.ok(result.handoff.summary.includes("Customer asked"));
    assert.equal(result.handoff.suggestedQueue, "general-support");
  }
});

test("agent answers in-scope questions and logs both paths", () => {
  const logger = new AnswerLogger();
  const agent = new SupportAgent([doc], { logger });
  const ok = agent.ask("refund within 14 days of first payment");
  assert.equal(ok.kind, "answer");
  if (ok.kind === "answer") {
    assert.ok(ok.citations.length >= 1);
    assert.equal(ok.citations[0].docSlug, "refunds");
  }
  const oos = agent.ask("How do I fix my bicycle brakes?");
  assert.equal(oos.kind, "escalation");
  assert.equal(logger.entries.length, 2);
  assert.equal(logger.entries[0].kind, "answer");
  assert.equal(logger.entries[1].kind, "escalation");
});

test("agent escalates questions about third-party products", () => {
  const agent = new SupportAgent([doc], { logger: new AnswerLogger() });
  const result = agent.ask("How do I cancel my Netflix subscription?");
  assert.equal(result.kind, "escalation");
  if (result.kind === "escalation") {
    assert.match(result.reason, /Netflix/);
  }
});

test("embedding retriever works offline with the hashing embedder", () => {
  const chunks = chunkDoc(doc);
  const retriever = new EmbeddingRetriever(chunks, new HashingEmbedder(64));
  const results = retriever.search("refund days payment", 1);
  assert.equal(results.length, 1);
  assert.equal(results[0].chunk.docSlug, "refunds");
});

test("extractive answer excludes weakly-related chunks (relevance floor)", () => {
  const keysDoc: SourceDoc = {
    slug: "api-keys",
    title: "API Keys",
    text: "# API Keys\n\nRevoked keys stop working immediately.",
  };
  const chunks = [...chunkDoc(doc), ...chunkDoc(keysDoc)];
  const retriever = new EmbeddingRetriever(chunks, new HashingEmbedder(64));
  const context = retriever.search("How do refunds work?", 4);
  const answer = composeExtractiveAnswer("How do refunds work?", context);
  assert.ok(answer.includes("[refunds#"), `expected a refunds citation, got: ${answer}`);
  assert.ok(!answer.includes("api-keys"), `off-topic chunk leaked into answer: ${answer}`);
});
