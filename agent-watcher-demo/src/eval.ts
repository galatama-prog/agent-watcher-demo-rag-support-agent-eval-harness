import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runWatcher } from "./harness.ts";
import { ScriptedModel } from "./model.ts";

// Eval suite for non-deterministic behaviour: each case injects a
// failure mode real models/tools produce and asserts the harness
// still reaches the correct outcome. Run: node src/eval.ts

interface CaseResult {
  name: string;
  pass: boolean;
  detail: string;
}

async function tempState(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "watcher-eval-"));
  return join(dir, "state.json");
}

const cases: { name: string; run: () => Promise<{ pass: boolean; detail: string }> }[] = [
  {
    name: "happy path queues only gate-passing listings",
    run: async () => {
      const r = await runWatcher(new ScriptedModel(), {
        feedPath: "data/feed-day1.json",
        statePath: await tempState(),
        runDate: "2026-12-07",
      });
      const ids = r.digest?.newListings.map((l) => l.id).sort() ?? [];
      return { pass: JSON.stringify(ids) === '["demo-001","demo-004"]', detail: `queued ${ids.join(", ")}` };
    },
  },
  {
    name: "malformed model step is repaired, run still succeeds",
    run: async () => {
      const r = await runWatcher(new ScriptedModel({ malformedFirstStep: true }), {
        feedPath: "data/feed-day1.json",
        statePath: await tempState(),
        runDate: "2026-12-07",
      });
      return { pass: r.repairsUsed === 1 && r.digest !== null, detail: `repairs=${r.repairsUsed}` };
    },
  },
  {
    name: "slow model step times out, repair recovers the run",
    run: async () => {
      const r = await runWatcher(new ScriptedModel({ slowFirstStepMs: 300 }), {
        feedPath: "data/feed-day1.json",
        statePath: await tempState(),
        runDate: "2026-12-07",
        modelTimeoutMs: 50,
      });
      return { pass: r.repairsUsed >= 1 && r.digest !== null, detail: `repairs=${r.repairsUsed}` };
    },
  },
  {
    name: "transient tool failure is retried",
    run: async () => {
      const r = await runWatcher(new ScriptedModel(), {
        feedPath: "data/feed-day1.json",
        statePath: await tempState(),
        runDate: "2026-12-07",
        toolFault: { failuresLeft: 1 },
      });
      return { pass: r.toolRetriesUsed === 1 && r.digest !== null, detail: `toolRetries=${r.toolRetriesUsed}` };
    },
  },
  {
    name: "unchanged rerun stays silent (change-only reporting)",
    run: async () => {
      const statePath = await tempState();
      await runWatcher(new ScriptedModel(), { feedPath: "data/feed-day1.json", statePath, runDate: "2026-12-07" });
      const second = await runWatcher(new ScriptedModel(), { feedPath: "data/feed-day1.json", statePath, runDate: "2026-12-07" });
      return { pass: second.digest === null, detail: "second digest is null" };
    },
  },
  {
    name: "day-2 diff reports new, changed, and removed",
    run: async () => {
      const statePath = await tempState();
      await runWatcher(new ScriptedModel(), { feedPath: "data/feed-day1.json", statePath, runDate: "2026-12-07" });
      const r = await runWatcher(new ScriptedModel(), { feedPath: "data/feed-day2.json", statePath, runDate: "2026-12-08" });
      const ok =
        r.digest?.newListings.map((l) => l.id).join() === "demo-006" &&
        r.digest?.changedListings.map((c) => c.after.id).join() === "demo-001" &&
        r.digest?.removedIds.join() === "demo-004";
      return { pass: Boolean(ok), detail: "new=demo-006 changed=demo-001 removed=demo-004" };
    },
  },
];

const results: CaseResult[] = [];
for (const c of cases) {
  try {
    const r = await c.run();
    results.push({ name: c.name, pass: r.pass, detail: r.detail });
  } catch (err) {
    results.push({ name: c.name, pass: false, detail: `threw: ${(err as Error).message}` });
  }
}

for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name} — ${r.detail}`);
const passed = results.filter((r) => r.pass).length;
console.log(`\nEval: ${passed}/${results.length} passed`);
if (passed !== results.length) process.exitCode = 1;
