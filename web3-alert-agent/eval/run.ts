// Eval runner: labelled scenarios -> precision / recall / duplicates / missed.

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AlertAgent } from "../src/agent.ts";
import { CheckpointStore } from "../src/checkpoint.ts";
import { RpcClient } from "../src/rpc.ts";
import { CollectingSink, producedKeys, scenarios, USDC, type ScenarioContext } from "./scenarios.ts";

async function main(): Promise<void> {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let duplicates = 0;
  let failedScenarios = 0;

  for (const scenario of scenarios) {
    const dir = await mkdtemp(join(tmpdir(), "web3-alert-eval-"));
    const sink = new CollectingSink();
    const ctx: ScenarioContext = {
      dir,
      sink,
      makeAgent: async (mock, rules, extra = {}) => {
        const agent = new AlertAgent(
          {
            rules,
            tokens: { [USDC]: { symbol: "USDC", decimals: 6 } },
            initialLookback: 5,
            ...(extra.digestWindowMs !== undefined ? { digestWindowMs: extra.digestWindowMs } : {}),
          },
          {
            client: new RpcClient(mock, { sleep: async () => {} }),
            store: extra.store ?? new CheckpointStore(join(dir, "checkpoint.json")),
            sinks: extra.sinks ?? [sink],
            clock: extra.clock ?? (() => 1_700_000_000_000),
            onError: () => {},
          },
        );
        await agent.init();
        return agent;
      },
    };

    const result = await scenario.run(ctx);
    const produced = producedKeys(sink.alerts);
    const expectedSet = new Set(result.expected);
    const producedSet = new Set(produced);
    const sTp = produced.filter((k) => expectedSet.has(k)).length;
    const sFp = produced.filter((k) => !expectedSet.has(k)).length;
    const sFn = result.expected.filter((k) => !producedSet.has(k)).length;
    const sDup = produced.length - producedSet.size;
    tp += sTp;
    fp += sFp;
    fn += sFn;
    duplicates += sDup;

    const failures = [...(result.extraFailures ?? [])];
    if (sFp > 0) failures.push(`false positives: ${produced.filter((k) => !expectedSet.has(k)).join(", ")}`);
    if (sFn > 0) failures.push(`missed: ${result.expected.filter((k) => !producedSet.has(k)).join(", ")}`);
    if (sDup > 0) failures.push(`${sDup} duplicate alert(s)`);

    if (failures.length === 0) {
      console.log(`PASS  ${scenario.name}`);
    } else {
      failedScenarios += 1;
      console.log(`FAIL  ${scenario.name}`);
      for (const f of failures) console.log(`      - ${f}`);
    }
  }

  const precision = tp + fp === 0 ? 1 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 1 : tp / (tp + fn);
  console.log("");
  console.log(`scenarios: ${scenarios.length} (${scenarios.length - failedScenarios} passed)`);
  console.log(`alert precision: ${(precision * 100).toFixed(1)}% (${tp}/${tp + fp})`);
  console.log(`alert recall:    ${(recall * 100).toFixed(1)}% (${tp}/${tp + fn})`);
  console.log(`duplicate alerts: ${duplicates}`);
  console.log(`missed events: ${fn}`);
  if (failedScenarios > 0 || duplicates > 0) process.exitCode = 1;
}

await main();
