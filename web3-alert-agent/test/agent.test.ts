import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AlertAgent } from "../src/agent.ts";
import { CheckpointStore } from "../src/checkpoint.ts";
import { parseAmount } from "../src/decode.ts";
import { MockRpc, transferLog } from "../src/mock-rpc.ts";
import { RpcClient, RpcError } from "../src/rpc.ts";
import { DigestBatcher, JsonlSink, WebhookSink, type AlertSink } from "../src/sinks.ts";
import type { Alert, AlertRule } from "../src/types.ts";

const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const ALICE = "0x1111111111111111111111111111111111111111";
const BOB = "0x2222222222222222222222222222222222222222";

class CollectingSink implements AlertSink {
  readonly name = "collecting";
  readonly alerts: Alert[] = [];
  async deliver(alert: Alert): Promise<void> {
    this.alerts.push(alert);
  }
}

const rule: AlertRule = { id: "usdc-100", eventTypes: ["Transfer"], minValue: parseAmount("100", 6) };

async function makeAgent(
  mock: MockRpc,
  sinks: AlertSink[],
  extra: { dir?: string; store?: CheckpointStore; digestWindowMs?: number; clock?: () => number } = {},
): Promise<AlertAgent> {
  const dir = extra.dir ?? (await mkdtemp(join(tmpdir(), "web3-alert-test-")));
  const agent = new AlertAgent(
    {
      rules: [rule],
      tokens: { [USDC]: { symbol: "USDC", decimals: 6 } },
      initialLookback: 5,
      ...(extra.digestWindowMs !== undefined ? { digestWindowMs: extra.digestWindowMs } : {}),
    },
    {
      client: new RpcClient(mock, { sleep: async () => {} }),
      store: extra.store ?? new CheckpointStore(join(dir, "checkpoint.json")),
      sinks,
      clock: extra.clock ?? (() => 1_700_000_000_000),
      onError: () => {},
    },
  );
  await agent.init();
  return agent;
}

test("dedupe: re-polling the same blocks never double-alerts", async () => {
  const sink = new CollectingSink();
  const mock = new MockRpc().addBlock(10, [
    transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("250", 6), blockNumber: 10 }),
  ]);
  const agent = await makeAgent(mock, [sink]);
  await agent.pollOnce();
  const second = await agent.pollOnce();
  await agent.pollOnce();
  assert.equal(sink.alerts.length, 1);
  assert.equal(second.duplicatesSuppressed, 1);
});

test("checkpoint resume: a new agent instance continues without re-alerting", async () => {
  const dir = await mkdtemp(join(tmpdir(), "web3-alert-test-"));
  const store = new CheckpointStore(join(dir, "checkpoint.json"));
  const sink = new CollectingSink();
  const mock = new MockRpc().addBlock(10, [
    transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("250", 6), blockNumber: 10 }),
  ]);
  const agentA = await makeAgent(mock, [sink], { store });
  await agentA.pollOnce();
  assert.equal(agentA.checkpoint?.lastBlock, 10);

  mock.addBlock(11, [
    transferLog({ contract: USDC, from: BOB, to: ALICE, value: parseAmount("300", 6), blockNumber: 11 }),
  ]);
  const agentB = await makeAgent(mock, [sink], { store });
  await agentB.pollOnce();
  assert.equal(sink.alerts.length, 2);
  assert.equal(agentB.checkpoint?.lastBlock, 11);
});

test("checkpoint file is written atomically and corrupt state fails loudly", async () => {
  const dir = await mkdtemp(join(tmpdir(), "web3-alert-test-"));
  const path = join(dir, "checkpoint.json");
  const store = new CheckpointStore(path);
  await store.save({ lastBlock: 42, seen: [{ key: "0xabc:0", block: 42 }] });
  assert.deepEqual(await store.load(), { lastBlock: 42, seen: [{ key: "0xabc:0", block: 42 }] });
  await writeFile(path, "{not json", "utf8");
  await assert.rejects(store.load(), /refusing to reset/);
});

test("retry: transient RPC failures back off and recover", async () => {
  const delays: number[] = [];
  const mock = new MockRpc([
    { onCall: 1, kind: "http500" },
    { onCall: 2, kind: "network" },
  ]).addBlock(10, []);
  const client = new RpcClient(mock, {
    baseDelayMs: 100,
    sleep: async (ms) => {
      delays.push(ms);
    },
  });
  assert.equal(await client.blockNumber(), 10);
  assert.deepEqual(delays, [100, 200]); // exponential backoff
});

test("retry: malformed responses are not retried", async () => {
  const mock = new MockRpc([{ onCall: 1, kind: "malformed" }]).addBlock(10, []);
  const client = new RpcClient(mock, { sleep: async () => {} });
  await assert.rejects(client.blockNumber(), (err: unknown) => {
    assert.ok(err instanceof RpcError);
    assert.equal(err.kind, "malformed");
    return true;
  });
  assert.equal(mock.calls.length, 1);
});

test("webhook failure falls back: alert is in JSONL and the error is recorded", async () => {
  const dir = await mkdtemp(join(tmpdir(), "web3-alert-test-"));
  const jsonlPath = join(dir, "alerts.jsonl");
  const failingFetch = (async () => {
    throw new Error("connection refused");
  }) as typeof fetch;
  const mock = new MockRpc().addBlock(10, [
    transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("250", 6), blockNumber: 10 }),
  ]);
  const agent = await makeAgent(mock, [
    new JsonlSink(jsonlPath),
    new WebhookSink("https://example.invalid/hook", { fetchImpl: failingFetch, sleep: async () => {} }),
  ]);
  const report = await agent.pollOnce();
  assert.equal(report.alertsDelivered, 1);
  assert.equal(report.sinkErrors.length, 1);
  const lines = (await readFile(jsonlPath, "utf8")).trim().split("\n");
  assert.equal(lines.length, 1);
  const parsed = JSON.parse(lines[0] as string) as { amount?: string };
  assert.equal(parsed.amount, "250 USDC");
});

test("digest batching: same-rule alerts collapse into one digest", async () => {
  let now = 1_000_000;
  const sink = new CollectingSink();
  const mock = new MockRpc().addBlock(10, [
    transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("250", 6), blockNumber: 10, logIndex: 0 }),
    transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("260", 6), blockNumber: 10, logIndex: 1 }),
    transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("270", 6), blockNumber: 10, logIndex: 2 }),
  ]);
  const agent = await makeAgent(mock, [sink], { digestWindowMs: 60_000, clock: () => now });
  await agent.pollOnce();
  assert.equal(sink.alerts.length, 0); // window still open
  now += 61_000;
  await agent.pollOnce();
  assert.equal(sink.alerts.length, 1);
  assert.equal(sink.alerts[0]?.severity, "digest");
  assert.equal(sink.alerts[0]?.digestCount, 3);
  assert.equal(sink.alerts[0]?.digestTxHashes?.length, 3);
});

test("DigestBatcher with window 0 passes alerts through immediately", () => {
  const batcher = new DigestBatcher(0);
  const alert = { ruleId: "r" } as Alert;
  assert.deepEqual(batcher.offer(alert), [alert]);
});

test("malformed logs inside a block do not stop the poll", async () => {
  const sink = new CollectingSink();
  const bad = transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("250", 6), blockNumber: 10, logIndex: 0 });
  bad.topics = ["0x12"];
  const good = transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("250", 6), blockNumber: 10, logIndex: 1 });
  const mock = new MockRpc().addBlock(10, [bad, good]);
  const agent = await makeAgent(mock, [sink]);
  const report = await agent.pollOnce();
  assert.equal(report.skipped.length, 1);
  assert.equal(sink.alerts.length, 1);
});
