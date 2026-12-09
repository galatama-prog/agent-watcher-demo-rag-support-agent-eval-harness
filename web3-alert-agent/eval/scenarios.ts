// Labelled eval scenarios. Each builds a scripted mock chain, runs the
// real agent against it, and declares the alerts that SHOULD be produced.
// The runner diffs expected vs produced; expectations are never edited to
// match buggy behaviour — the agent gets fixed instead.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { AlertAgent } from "../src/agent.ts";
import { CheckpointStore } from "../src/checkpoint.ts";
import { parseAmount } from "../src/decode.ts";
import { MockRpc, approvalLog, transferLog, unknownLog } from "../src/mock-rpc.ts";
import { RpcClient } from "../src/rpc.ts";
import { JsonlSink, WebhookSink, type AlertSink } from "../src/sinks.ts";
import type { Alert, AlertRule } from "../src/types.ts";

export const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
export const ALICE = "0x1111111111111111111111111111111111111111";
export const BOB = "0x2222222222222222222222222222222222222222";
export const WHALE = "0x3333333333333333333333333333333333333333";

export class CollectingSink implements AlertSink {
  readonly name = "collecting";
  readonly alerts: Alert[] = [];
  async deliver(alert: Alert): Promise<void> {
    this.alerts.push(alert);
  }
}

export interface ScenarioContext {
  dir: string;
  sink: CollectingSink;
  makeAgent: (
    mock: MockRpc,
    rules: AlertRule[],
    extra?: { sinks?: AlertSink[]; digestWindowMs?: number; store?: CheckpointStore; clock?: () => number },
  ) => Promise<AlertAgent>;
}

export interface ScenarioResult {
  /** Expected alert keys: `${txHash}:${ruleId}`, or `digest:${ruleId}`. */
  expected: string[];
  /** Extra assertions beyond key matching; returns failure strings. */
  extraFailures?: string[];
}

export interface Scenario {
  name: string;
  run: (ctx: ScenarioContext) => Promise<ScenarioResult>;
}

export function producedKeys(alerts: Alert[]): string[] {
  return alerts.map((a) =>
    a.severity === "digest" ? `digest:${a.ruleId}` : `${a.event.txHash}:${a.ruleId}`,
  );
}

const baseRule: AlertRule = {
  id: "usdc-100",
  eventTypes: ["Transfer"],
  contracts: [USDC],
  minValue: parseAmount("100", 6),
  whaleValue: parseAmount("100000", 6),
};

export const scenarios: Scenario[] = [
  {
    name: "normal transfer above threshold alerts",
    run: async (ctx) => {
      const log = transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("250", 6), blockNumber: 10 });
      const mock = new MockRpc().addBlock(10, [log]);
      const agent = await ctx.makeAgent(mock, [baseRule]);
      await agent.pollOnce();
      return { expected: [`${log.transactionHash}:usdc-100`] };
    },
  },
  {
    name: "whale transfer alerts with whale severity",
    run: async (ctx) => {
      const log = transferLog({ contract: USDC, from: WHALE, to: BOB, value: parseAmount("500000", 6), blockNumber: 10 });
      const mock = new MockRpc().addBlock(10, [log]);
      const agent = await ctx.makeAgent(mock, [baseRule]);
      await agent.pollOnce();
      const failures = ctx.sink.alerts[0]?.severity === "whale" ? [] : ["severity is not whale"];
      return { expected: [`${log.transactionHash}:usdc-100`], extraFailures: failures };
    },
  },
  {
    name: "below-threshold transfer stays silent",
    run: async (ctx) => {
      const mock = new MockRpc().addBlock(10, [
        transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("50", 6), blockNumber: 10 }),
      ]);
      const agent = await ctx.makeAgent(mock, [baseRule]);
      await agent.pollOnce();
      return { expected: [] };
    },
  },
  {
    name: "exactly at threshold alerts (inclusive boundary)",
    run: async (ctx) => {
      const log = transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("100", 6), blockNumber: 10 });
      const mock = new MockRpc().addBlock(10, [log]);
      const agent = await ctx.makeAgent(mock, [baseRule]);
      await agent.pollOnce();
      return { expected: [`${log.transactionHash}:usdc-100`] };
    },
  },
  {
    name: "one base unit below threshold stays silent",
    run: async (ctx) => {
      const mock = new MockRpc().addBlock(10, [
        transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("100", 6) - 1n, blockNumber: 10 }),
      ]);
      const agent = await ctx.makeAgent(mock, [baseRule]);
      await agent.pollOnce();
      return { expected: [] };
    },
  },
  {
    name: "watchlist from-match alerts",
    run: async (ctx) => {
      const rule: AlertRule = { id: "watch-alice", watch: { match: "from", addresses: [ALICE] } };
      const log = transferLog({ contract: USDC, from: ALICE, to: BOB, value: 1n, blockNumber: 10 });
      const mock = new MockRpc().addBlock(10, [log]);
      const agent = await ctx.makeAgent(mock, [rule]);
      await agent.pollOnce();
      return { expected: [`${log.transactionHash}:watch-alice`] };
    },
  },
  {
    name: "watchlist to-match alerts",
    run: async (ctx) => {
      const rule: AlertRule = { id: "watch-bob-in", watch: { match: "to", addresses: [BOB] } };
      const log = transferLog({ contract: USDC, from: ALICE, to: BOB, value: 1n, blockNumber: 10 });
      const mock = new MockRpc().addBlock(10, [log]);
      const agent = await ctx.makeAgent(mock, [rule]);
      await agent.pollOnce();
      return { expected: [`${log.transactionHash}:watch-bob-in`] };
    },
  },
  {
    name: "watchlist miss stays silent",
    run: async (ctx) => {
      const rule: AlertRule = { id: "watch-alice", watch: { match: "from", addresses: [ALICE] } };
      const mock = new MockRpc().addBlock(10, [
        transferLog({ contract: USDC, from: BOB, to: WHALE, value: parseAmount("999999", 6), blockNumber: 10 }),
      ]);
      const agent = await ctx.makeAgent(mock, [rule]);
      await agent.pollOnce();
      return { expected: [] };
    },
  },
  {
    name: "approval rule alerts on large allowance",
    run: async (ctx) => {
      const rule: AlertRule = { id: "big-approvals", eventTypes: ["Approval"], minValue: parseAmount("10000", 6) };
      const log = approvalLog({ contract: USDC, owner: ALICE, spender: BOB, value: parseAmount("50000", 6), blockNumber: 10 });
      const mock = new MockRpc().addBlock(10, [log]);
      const agent = await ctx.makeAgent(mock, [rule]);
      await agent.pollOnce();
      return { expected: [`${log.transactionHash}:big-approvals`] };
    },
  },
  {
    name: "unknown event alerts under an any-kind rule",
    run: async (ctx) => {
      const rule: AlertRule = { id: "any-event", contracts: [USDC] };
      const log = unknownLog({ contract: USDC, topic0: "0x" + "cd".repeat(32), blockNumber: 10 });
      const mock = new MockRpc().addBlock(10, [log]);
      const agent = await ctx.makeAgent(mock, [rule]);
      await agent.pollOnce();
      return { expected: [`${log.transactionHash}:any-event`] };
    },
  },
  {
    name: "malformed log is skipped, valid log behind it still alerts",
    run: async (ctx) => {
      const bad = transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("250", 6), blockNumber: 10, logIndex: 0 });
      bad.data = "0x1234"; // not a uint256 word
      const good = transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("250", 6), blockNumber: 10, logIndex: 1 });
      const mock = new MockRpc().addBlock(10, [bad, good]);
      const agent = await ctx.makeAgent(mock, [baseRule]);
      const report = await agent.pollOnce();
      const failures = report.skipped.length === 1 ? [] : [`expected 1 skipped log, got ${report.skipped.length}`];
      return { expected: [`${good.transactionHash}:usdc-100`], extraFailures: failures };
    },
  },
  {
    name: "reorg replay produces no duplicate alert",
    run: async (ctx) => {
      const log = transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("250", 6), blockNumber: 10 });
      const mock = new MockRpc().addBlock(10, [log]);
      const agent = await ctx.makeAgent(mock, [baseRule]);
      await agent.pollOnce();
      const second = await agent.pollOnce(); // re-scan replays block 10
      const failures = second.duplicatesSuppressed === 1 ? [] : [`expected 1 suppressed duplicate, got ${second.duplicatesSuppressed}`];
      return { expected: [`${log.transactionHash}:usdc-100`], extraFailures: failures };
    },
  },
  {
    name: "transient RPC failure is retried and the alert still fires",
    run: async (ctx) => {
      const log = transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("250", 6), blockNumber: 10 });
      // Call 1 = initial blockNumber, 2 = poll blockNumber, 3 = getLogs (fails).
      const mock = new MockRpc([{ onCall: 3, kind: "http500" }]).addBlock(10, [log]);
      const agent = await ctx.makeAgent(mock, [baseRule]);
      await agent.pollOnce();
      return { expected: [`${log.transactionHash}:usdc-100`] };
    },
  },
  {
    name: "restart resumes from checkpoint without re-alerting",
    run: async (ctx) => {
      const store = new CheckpointStore(join(ctx.dir, "checkpoint.json"));
      const first = transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("250", 6), blockNumber: 10 });
      const mock = new MockRpc().addBlock(10, [first]);
      const agentA = await ctx.makeAgent(mock, [baseRule], { store });
      await agentA.pollOnce();
      // "Restart": a brand-new agent instance over the same checkpoint file.
      const second = transferLog({ contract: USDC, from: BOB, to: ALICE, value: parseAmount("300", 6), blockNumber: 11 });
      mock.addBlock(11, [second]);
      const agentB = await ctx.makeAgent(mock, [baseRule], { store });
      await agentB.pollOnce();
      return { expected: [`${first.transactionHash}:usdc-100`, `${second.transactionHash}:usdc-100`] };
    },
  },
  {
    name: "webhook failure still persists the alert to JSONL",
    run: async (ctx) => {
      const jsonlPath = join(ctx.dir, "alerts.jsonl");
      const failingFetch = (async () => {
        throw new Error("connection refused");
      }) as typeof fetch;
      const sinks: AlertSink[] = [
        new JsonlSink(jsonlPath),
        new WebhookSink("https://example.invalid/hook", { fetchImpl: failingFetch, sleep: async () => {} }),
        ctx.sink,
      ];
      const log = transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("250", 6), blockNumber: 10 });
      const mock = new MockRpc().addBlock(10, [log]);
      const agent = await ctx.makeAgent(mock, [baseRule], { sinks });
      const report = await agent.pollOnce();
      const lines = (await readFile(jsonlPath, "utf8")).trim().split("\n").filter(Boolean);
      const failures: string[] = [];
      if (lines.length !== 1) failures.push(`expected 1 JSONL line, got ${lines.length}`);
      if (report.sinkErrors.length === 0) failures.push("webhook failure was not recorded");
      return { expected: [`${log.transactionHash}:usdc-100`], extraFailures: failures };
    },
  },
  {
    name: "digest batching collapses same-rule alerts in the window",
    run: async (ctx) => {
      let now = 1_000_000;
      const logs = [0, 1, 2].map((i) =>
        transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("250", 6), blockNumber: 10, logIndex: i }),
      );
      const mock = new MockRpc().addBlock(10, logs);
      const agent = await ctx.makeAgent(mock, [baseRule], {
        digestWindowMs: 60_000,
        clock: () => now,
      });
      await agent.pollOnce();
      now += 61_000; // window elapses
      await agent.pollOnce();
      const digest = ctx.sink.alerts[0];
      const failures: string[] = [];
      if (ctx.sink.alerts.length !== 1) failures.push(`expected 1 digest alert, got ${ctx.sink.alerts.length}`);
      if (digest?.digestCount !== 3) failures.push(`expected digestCount 3, got ${digest?.digestCount}`);
      return { expected: ["digest:usdc-100"], extraFailures: failures };
    },
  },
];
