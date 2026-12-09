// Model adapter interface. Production code swaps ScriptedModel for an
// OpenAI/Claude adapter that returns the same structured steps; the
// harness, validator, and evals do not change.

export interface ModelContext {
  goal: string;
  history: string[]; // bounded by the harness (context management)
  repairNote: string | null; // set after a validation failure
}

export interface ModelAdapter {
  complete(ctx: ModelContext): Promise<unknown>;
}

// Deterministic model for the demo and evals: fetch -> score -> digest -> final.
// `faults` injects the failure modes real models produce, so the harness's
// repair and retry paths are exercised on every eval run.
export interface Faults {
  malformedFirstStep?: boolean; // return invalid JSON shape once
  slowFirstStepMs?: number; // exceed the harness timeout once
}

export class ScriptedModel implements ModelAdapter {
  private calls = 0;
  private faults: Faults;

  constructor(faults: Faults = {}) {
    this.faults = faults;
  }

  async complete(ctx: ModelContext): Promise<unknown> {
    this.calls += 1;

    if (this.faults.slowFirstStepMs && this.calls === 1) {
      await new Promise((r) => setTimeout(r, this.faults.slowFirstStepMs));
    }
    if (this.faults.malformedFirstStep && this.calls === 1) {
      return { action: "call_tool", name: "fetch" }; // wrong shape on purpose
    }

    const done = (marker: string) => ctx.history.some((h) => h.includes(marker));
    if (!done("tool:fetch_listings")) return { action: "tool_call", tool: "fetch_listings", args: {} };
    if (!done("tool:score_all")) return { action: "tool_call", tool: "score_all", args: {} };
    if (!done("tool:emit_digest")) return { action: "tool_call", tool: "emit_digest", args: {} };
    return { action: "final", summary: "Watcher run complete." };
  }
}
