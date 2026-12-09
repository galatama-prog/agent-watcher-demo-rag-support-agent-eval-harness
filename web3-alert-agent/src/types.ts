// Shared types for the contract-event alert agent.
//
// Amounts are BigInt end-to-end (token base units). No float ever touches
// a token amount: thresholds compare BigInts, formatting is string math.

export interface RawLog {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string; // hex quantity
  transactionHash: string;
  logIndex: string; // hex quantity
  removed?: boolean;
}

export type EventKind = "Transfer" | "Approval" | "Unknown";

export interface DecodedEvent {
  kind: EventKind;
  contract: string; // lowercase address
  blockNumber: number;
  txHash: string; // lowercase
  logIndex: number;
  /** Transfer/Approval only. */
  from?: string;
  /** Transfer: recipient. Approval: spender. */
  to?: string;
  /** Transfer value / Approval allowance, in token base units. */
  value?: bigint;
  /** Unknown events: raw material preserved verbatim. */
  topic0?: string;
  topics?: string[];
  data?: string;
}

export interface SkippedLog {
  reason: string;
  txHash?: string;
  logIndex?: number;
}

export type DecodeResult =
  | { ok: true; event: DecodedEvent }
  | { ok: false; skipped: SkippedLog };

export interface TokenInfo {
  symbol: string;
  decimals: number;
}

export type AddressMatch = "from" | "to" | "either";

export interface AlertRule {
  id: string;
  /** Event kinds this rule applies to; omitted = all kinds. */
  eventTypes?: EventKind[];
  /** Contract allowlist (lowercase addresses); omitted = any contract. */
  contracts?: string[];
  /** Watchlist: alert only when from/to matches. Omitted = any address. */
  watch?: { match: AddressMatch; addresses: string[] };
  /** Minimum value in token base units (inclusive). BigInt comparison. */
  minValue?: bigint;
  /** At or above this value the alert is flagged as a whale. */
  whaleValue?: bigint;
}

export interface Alert {
  ruleId: string;
  severity: "normal" | "whale" | "digest";
  event: DecodedEvent;
  /** Human-readable amount, e.g. "1,250.5 USDC". Present for valued events. */
  amount?: string;
  summary: string;
  /** Digest alerts only: how many alerts were batched, and their tx hashes. */
  digestCount?: number;
  digestTxHashes?: string[];
  detectedAt: string; // ISO timestamp from the injected clock
}

export interface CheckpointState {
  lastBlock: number;
  /** Dedupe entries inside the re-scan window: key = `${txHash}:${logIndex}`. */
  seen: Array<{ key: string; block: number }>;
}

export interface PollReport {
  headBlock: number;
  fromBlock: number;
  logsSeen: number;
  skipped: SkippedLog[];
  duplicatesSuppressed: number;
  alertsDelivered: number;
  sinkErrors: string[];
}

export type Clock = () => number; // ms since epoch
export type Sleep = (ms: number) => Promise<void>;

export const systemClock: Clock = () => Date.now();
export const systemSleep: Sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));
