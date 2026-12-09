// Shared types for the watcher harness. Erasable TypeScript only,
// so Node >= 22.6 runs this directly with no build step.

export type Pay =
  | { kind: "hourly"; min: number; max: number }
  | { kind: "fixed"; amount: number }
  | { kind: "unstated" }
  | { kind: "revenue_share" };

export interface Listing {
  id: string;
  title: string;
  source: string;
  location: string; // e.g. "Worldwide", "Asia", "Indonesia", "US only"
  pay: Pay;
  stack: string[];
  postedAt: string; // ISO date
  url: string;
}

export interface GateResult {
  id: string;
  pass: boolean;
  score: number; // 0..100, only meaningful when pass is true
  reasons: string[]; // why it passed or failed, one line per gate
}

// The model must answer with exactly one of these shapes every step.
// Anything else is rejected by the validator and repaired (see validate.ts).
export type ModelStep =
  | { action: "tool_call"; tool: "fetch_listings" | "score_all" | "emit_digest"; args: Record<string, unknown> }
  | { action: "final"; summary: string };

export interface Digest {
  runDate: string;
  newListings: Listing[];
  changedListings: { before: Listing; after: Listing }[];
  removedIds: string[];
  rejected: GateResult[];
}

export interface WatcherState {
  lastRunDate: string | null;
  seen: Record<string, Listing>; // id -> last accepted version
}

export interface RunResult {
  digest: Digest | null; // null = nothing changed, stay silent
  stepsUsed: number;
  repairsUsed: number;
  toolRetriesUsed: number;
  trace: string[];
}
