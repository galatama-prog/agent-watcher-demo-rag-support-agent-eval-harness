import type { ModelStep } from "./types.ts";

// Strict structured-output validation. The harness never executes a
// model step that does not pass this check; instead it sends the error
// back to the model as a repair prompt (bounded retries in harness.ts).

const TOOLS = ["fetch_listings", "score_all", "emit_digest"];

export function validateModelStep(raw: unknown): { ok: true; step: ModelStep } | { ok: false; error: string } {
  if (typeof raw !== "object" || raw === null) {
    return { ok: false, error: "step must be a JSON object" };
  }
  const obj = raw as Record<string, unknown>;

  if (obj.action === "final") {
    if (typeof obj.summary !== "string" || obj.summary.length === 0) {
      return { ok: false, error: "final step needs a non-empty string summary" };
    }
    return { ok: true, step: { action: "final", summary: obj.summary } };
  }

  if (obj.action === "tool_call") {
    if (typeof obj.tool !== "string" || !TOOLS.includes(obj.tool)) {
      return { ok: false, error: `tool must be one of ${TOOLS.join(", ")}` };
    }
    if (typeof obj.args !== "object" || obj.args === null || Array.isArray(obj.args)) {
      return { ok: false, error: "tool_call args must be an object" };
    }
    return {
      ok: true,
      step: { action: "tool_call", tool: obj.tool as "fetch_listings" | "score_all" | "emit_digest", args: obj.args as Record<string, unknown> },
    };
  }

  return { ok: false, error: 'action must be "tool_call" or "final"' };
}
