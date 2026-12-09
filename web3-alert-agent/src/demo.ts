// Offline demo: scripted mock chain through the real agent pipeline.
//
// Scenario beats: normal transfer (alerts), whale transfer (alerts,
// highlighted), below-threshold transfer (silent), a reorg replay of an
// already-seen log (suppressed), and a transient RPC failure (retried,
// then succeeds). No network, no API keys.

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AlertAgent } from "./agent.ts";
import { CheckpointStore } from "./checkpoint.ts";
import { parseAmount } from "./decode.ts";
import { MockRpc, transferLog } from "./mock-rpc.ts";
import { RpcClient } from "./rpc.ts";
import { ConsoleSink, JsonlSink } from "./sinks.ts";
import type { AlertRule } from "./types.ts";

const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const ALICE = "0x1111111111111111111111111111111111111111";
const BOB = "0x2222222222222222222222222222222222222222";
const WHALE = "0x3333333333333333333333333333333333333333";
const EXCHANGE = "0x4444444444444444444444444444444444444444";

const rules: AlertRule[] = [
  {
    id: "usdc-transfers-100",
    eventTypes: ["Transfer"],
    contracts: [USDC],
    minValue: parseAmount("100", 6),
    whaleValue: parseAmount("100000", 6),
  },
];

async function main(): Promise<void> {
  const stateDir = await mkdtemp(join(tmpdir(), "web3-alert-demo-"));
  const jsonlPath = join(stateDir, "alerts.jsonl");
  console.log(`state dir: ${stateDir}\n`);

  // Block 100: normal transfer (alerts). Block 101: whale (alerts).
  // Block 102: below threshold (silent). Poll 2 replays block 101 (reorg).
  const whaleTx = transferLog({
    contract: USDC, from: WHALE, to: EXCHANGE,
    value: parseAmount("250000", 6), blockNumber: 101, tx: "0x" + "ab".repeat(32),
  });
  const mock = new MockRpc([{ onCall: 5, kind: "http500" }]) // poll 2's getLogs fails once
    .addBlock(100, [
      transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("250.5", 6), blockNumber: 100 }),
    ])
    .addBlock(101, [whaleTx])
    .addBlock(102, [
      transferLog({ contract: USDC, from: BOB, to: ALICE, value: parseAmount("12", 6), blockNumber: 102 }),
    ]);

  let tick = 0;
  const agent = new AlertAgent(
    { rules, tokens: { [USDC]: { symbol: "USDC", decimals: 6 } }, initialLookback: 2 },
    {
      client: new RpcClient(mock, { sleep: async () => {} }),
      store: new CheckpointStore(join(stateDir, "checkpoint.json")),
      sinks: [new JsonlSink(jsonlPath), new ConsoleSink()],
      clock: () => 1_700_000_000_000 + tick++ * 1000,
    },
  );
  await agent.init();

  console.log("— poll 1: blocks 100-102 —");
  const r1 = await agent.pollOnce();
  console.log(
    `logs=${r1.logsSeen} alerts=${r1.alertsDelivered} duplicatesSuppressed=${r1.duplicatesSuppressed} skipped=${r1.skipped.length}\n`,
  );

  console.log("— poll 2: reorg replays block 101; first getLogs call returns HTTP 500 and is retried —");
  const r2 = await agent.pollOnce();
  console.log(
    `logs=${r2.logsSeen} alerts=${r2.alertsDelivered} duplicatesSuppressed=${r2.duplicatesSuppressed} (re-scan replayed blocks 100-102; every already-seen log suppressed, no double alert)\n`,
  );

  console.log("— poll 3: new block 103 with another normal transfer —");
  mock.addBlock(103, [
    transferLog({ contract: USDC, from: EXCHANGE, to: ALICE, value: parseAmount("500", 6), blockNumber: 103 }),
  ]);
  const r3 = await agent.pollOnce();
  console.log(`logs=${r3.logsSeen} alerts=${r3.alertsDelivered}\n`);

  console.log(`alerts persisted to JSONL: ${jsonlPath}`);
  console.log("demo done: 3 alerts expected (250.5, whale 250,000, 500 USDC); 12 USDC stayed silent; replay suppressed.");
}

await main();
