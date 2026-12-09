import { formatDigest, runWatcher } from "./harness.ts";
import { ScriptedModel } from "./model.ts";

// Demo run: node src/main.ts [feedPath] [statePath] [runDate]
// Defaults simulate two days: run it once for day 1, then with
// data/feed-day2.json and 2026-12-08 to see the change-only diff.

const feedPath = process.argv[2] ?? "data/feed-day1.json";
const statePath = process.argv[3] ?? "data/state.json";
const runDate = process.argv[4] ?? "2026-12-07";

const result = await runWatcher(new ScriptedModel(), { feedPath, statePath, runDate });

console.log(result.trace.join("\n"));
console.log(`steps=${result.stepsUsed} repairs=${result.repairsUsed} toolRetries=${result.toolRetriesUsed}`);
console.log(result.digest ? formatDigest(result.digest) : "No changes — staying silent.");
