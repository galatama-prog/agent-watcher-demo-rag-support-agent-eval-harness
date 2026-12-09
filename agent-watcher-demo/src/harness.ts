import { DEFAULT_PROFILE, scoreListing, type Profile } from "./gates.ts";
import type { ModelAdapter } from "./model.ts";
import { diffListings, loadState, saveState } from "./state.ts";
import { fetchListings, withRetry, withTimeout } from "./tools.ts";
import type { Digest, GateResult, Listing, RunResult } from "./types.ts";
import { validateModelStep } from "./validate.ts";

// The agent harness: a bounded tool-calling loop around a model adapter.
// Design rules, each exercised by the eval suite:
//  - every model step is schema-validated before execution
//  - invalid steps get a repair prompt, at most maxRepairs times
//  - model and tool calls run under timeouts with bounded retries
//  - context is a capped history, never an unbounded transcript
//  - the run emits a digest only when state actually changed

export interface HarnessOptions {
  feedPath: string;
  statePath: string;
  runDate: string;
  profile?: Profile;
  maxSteps?: number;
  maxRepairs?: number;
  modelTimeoutMs?: number;
  toolTimeoutMs?: number;
  toolFault?: { failuresLeft: number };
}

const HISTORY_CAP = 12;

export async function runWatcher(model: ModelAdapter, opts: HarnessOptions): Promise<RunResult> {
  const profile = opts.profile ?? DEFAULT_PROFILE;
  const maxSteps = opts.maxSteps ?? 8;
  const maxRepairs = opts.maxRepairs ?? 3;
  const trace: string[] = [];
  const history: string[] = [];
  let repairsUsed = 0;
  let toolRetriesUsed = 0;
  let repairNote: string | null = null;

  let listings: Listing[] = [];
  let accepted: Listing[] = [];
  let rejected: GateResult[] = [];
  let digest: Digest | null = null;
  let hasFetched = false;
  let hasScored = false;

  const remember = (line: string) => {
    history.push(line);
    if (history.length > HISTORY_CAP) history.splice(0, history.length - HISTORY_CAP);
  };

  for (let step = 1; step <= maxSteps; step += 1) {
    let raw: unknown;
    try {
      raw = await withTimeout(
        model.complete({ goal: "Scan listings, score them, emit a change-only digest.", history, repairNote }),
        opts.modelTimeoutMs ?? 2_000,
        "model call",
      );
    } catch (err) {
      // Timeout or transport failure: treat like a bad step and repair.
      repairsUsed += 1;
      repairNote = `Previous model call failed: ${(err as Error).message}. Respond with a valid step.`;
      trace.push(`step ${step}: model call failed, repair ${repairsUsed}/${maxRepairs}`);
      if (repairsUsed > maxRepairs) throw new Error("model repair budget exhausted");
      continue;
    }

    const validated = validateModelStep(raw);
    if (!validated.ok) {
      repairsUsed += 1;
      repairNote = `Your last step was invalid: ${validated.error}. Respond with a valid step.`;
      trace.push(`step ${step}: invalid step (${validated.error}), repair ${repairsUsed}/${maxRepairs}`);
      if (repairsUsed > maxRepairs) throw new Error("model repair budget exhausted");
      continue;
    }
    repairNote = null;
    const action = validated.step;

    if (action.action === "final") {
      trace.push(`step ${step}: final (${action.summary})`);
      return { digest, stepsUsed: step, repairsUsed, toolRetriesUsed, trace };
    }

    trace.push(`step ${step}: tool:${action.tool}`);
    remember(`tool:${action.tool}`);

    // Tool-ordering guard: scoring needs a fetch first, and emitting a
    // digest needs a score first. Without this, a model calling
    // emit_digest first would diff against an empty accepted set,
    // report every known listing as REMOVED, and wipe saved state.
    const orderError =
      action.tool === "score_all" && !hasFetched
        ? "score_all called before fetch_listings"
        : action.tool === "emit_digest" && !hasScored
          ? "emit_digest called before score_all"
          : null;
    if (orderError) {
      repairsUsed += 1;
      repairNote = `Tool order error: ${orderError}. Fetch listings, then score them, then emit the digest.`;
      trace.push(`step ${step}: tool order error (${orderError}), repair ${repairsUsed}/${maxRepairs}`);
      if (repairsUsed > maxRepairs) throw new Error("model repair budget exhausted");
      continue;
    }

    if (action.tool === "fetch_listings") {
      const result = await withRetry(
        () => withTimeout(fetchListings(opts.feedPath, opts.toolFault), opts.toolTimeoutMs ?? 2_000, "fetch_listings"),
        2,
        "fetch_listings",
      );
      listings = result.value;
      hasFetched = true;
      toolRetriesUsed += result.retriesUsed;
      remember(`fetched ${listings.length} listings`);
    } else if (action.tool === "score_all") {
      const scored = listings.map((l) => ({ listing: l, gate: scoreListing(l, profile, opts.runDate) }));
      accepted = scored.filter((s) => s.gate.pass).map((s) => s.listing);
      rejected = scored.filter((s) => !s.gate.pass).map((s) => s.gate);
      hasScored = true;
      remember(`scored: ${accepted.length} accepted, ${rejected.length} rejected`);
    } else if (action.tool === "emit_digest") {
      const state = await loadState(opts.statePath);
      const diff = diffListings(state.seen, accepted);
      const changed = diff.newListings.length + diff.changedListings.length + diff.removedIds.length > 0;
      digest = changed ? { runDate: opts.runDate, ...diff, rejected } : null;
      const nextSeen: Record<string, Listing> = {};
      for (const l of accepted) nextSeen[l.id] = l;
      await saveState(opts.statePath, { lastRunDate: opts.runDate, seen: nextSeen });
      remember(changed ? "digest emitted" : "no changes, silent");
    }
  }

  throw new Error(`harness exceeded ${maxSteps} steps without a final step`);
}

export function formatDigest(digest: Digest): string {
  const pay = (l: Listing) =>
    l.pay.kind === "hourly" ? `$${l.pay.min}-${l.pay.max}/hr` : l.pay.kind === "fixed" ? `$${l.pay.amount} fixed` : l.pay.kind;
  const lines: string[] = [`Watcher digest — ${digest.runDate}`];
  for (const l of digest.newListings) lines.push(`NEW     ${l.title} (${pay(l)}, ${l.location}) ${l.url}`);
  for (const c of digest.changedListings) lines.push(`CHANGED ${c.after.title}: ${pay(c.before)} -> ${pay(c.after)}`);
  for (const id of digest.removedIds) lines.push(`REMOVED ${id} (no longer in feed)`);
  for (const r of digest.rejected) lines.push(`reject  ${r.id}: ${r.reasons.filter((x) => x.includes("rejected") || x.includes("stale")).join("; ")}`);
  return lines.join("\n");
}
