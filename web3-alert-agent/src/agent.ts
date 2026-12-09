// The alert agent: poll -> decode -> rules -> dedupe/checkpoint -> sinks.
//
// Reorg safety: every poll re-scans a trailing window of blocks. Logs in
// that window that were already alerted are suppressed by the persisted
// (txHash, logIndex) dedupe set, so a reorg replay — or a restart — can
// never double-alert. The checkpoint is saved after each block, so a
// crash loses at most the block in flight, which the re-scan re-covers.

import { CheckpointStore, dedupeKey } from "./checkpoint.ts";
import { decodeLog, formatAmount } from "./decode.ts";
import type { RpcClient } from "./rpc.ts";
import { matchRules, normaliseRule } from "./rules.ts";
import { DigestBatcher, type AlertSink } from "./sinks.ts";
import type {
  Alert,
  AlertRule,
  CheckpointState,
  Clock,
  DecodedEvent,
  PollReport,
  TokenInfo,
} from "./types.ts";
import { systemClock } from "./types.ts";

export interface AgentConfig {
  rules: AlertRule[];
  /** Token metadata by lowercase contract address (decimals for formatting). */
  tokens?: Record<string, TokenInfo>;
  /** Blocks re-scanned each poll for reorg safety. Default 12. */
  rescanWindow?: number;
  /** On first run (no checkpoint), how far back to scan. Default 0 = head only. */
  initialLookback?: number;
  /** Digest window per rule in ms; 0 disables batching. Default 0. */
  digestWindowMs?: number;
  /** Restrict eth_getLogs to these contracts when set. */
  contracts?: string[];
}

export interface AgentDeps {
  client: RpcClient;
  store: CheckpointStore;
  sinks: AlertSink[];
  clock?: Clock;
  onError?: (message: string) => void;
}

export class AlertAgent {
  private readonly client: RpcClient;
  private readonly store: CheckpointStore;
  private readonly sinks: AlertSink[];
  private readonly clock: Clock;
  private readonly onError: (message: string) => void;
  private readonly rules: AlertRule[];
  private readonly tokens: Record<string, TokenInfo>;
  private readonly rescanWindow: number;
  private readonly initialLookback: number;
  private readonly contracts?: string[];
  private readonly batcher: DigestBatcher;
  private state: CheckpointState | undefined;

  constructor(config: AgentConfig, deps: AgentDeps) {
    this.rules = config.rules.map(normaliseRule);
    this.tokens = config.tokens ?? {};
    this.rescanWindow = config.rescanWindow ?? 12;
    this.initialLookback = config.initialLookback ?? 0;
    if (config.contracts !== undefined) {
      this.contracts = config.contracts.map((a) => a.toLowerCase());
    }
    this.client = deps.client;
    this.store = deps.store;
    this.sinks = deps.sinks;
    this.clock = deps.clock ?? systemClock;
    this.onError = deps.onError ?? ((m) => console.error(m));
    this.batcher = new DigestBatcher(config.digestWindowMs ?? 0, this.clock);
  }

  async init(): Promise<void> {
    this.state = await this.store.load();
  }

  get checkpoint(): CheckpointState | undefined {
    return this.state;
  }

  async pollOnce(): Promise<PollReport> {
    if (this.state === undefined) {
      const head = await this.client.blockNumber();
      this.state = { lastBlock: Math.max(0, head - this.initialLookback), seen: [] };
      await this.store.save(this.state);
    }
    const state = this.state;
    const head = await this.client.blockNumber();
    const fromBlock = Math.max(0, Math.min(state.lastBlock, head) - this.rescanWindow + 1);
    const report: PollReport = {
      headBlock: head,
      fromBlock,
      logsSeen: 0,
      skipped: [],
      duplicatesSuppressed: 0,
      alertsDelivered: 0,
      sinkErrors: [],
    };
    if (fromBlock > head) return report;

    const seenKeys = new Set(state.seen.map((e) => e.key));
    const logs = await this.client.getLogs(fromBlock, head, this.contracts);
    report.logsSeen = logs.length;

    // Process block by block so the checkpoint advances monotonically.
    const byBlock = new Map<number, typeof logs>();
    for (const log of logs) {
      const b = Number(BigInt(log.blockNumber ?? "0x0"));
      const bucket = byBlock.get(b) ?? [];
      bucket.push(log);
      byBlock.set(b, bucket);
    }

    for (let block = fromBlock; block <= head; block += 1) {
      const blockLogs = (byBlock.get(block) ?? []).sort(
        (a, b) => Number(BigInt(a.logIndex)) - Number(BigInt(b.logIndex)),
      );
      for (const log of blockLogs) {
        const decoded = decodeLog(log);
        if (!decoded.ok) {
          report.skipped.push(decoded.skipped);
          continue;
        }
        const event = decoded.event;
        const key = dedupeKey(event.txHash, event.logIndex);
        if (seenKeys.has(key)) {
          report.duplicatesSuppressed += 1;
          continue;
        }
        const matches = matchRules(event, this.rules);
        if (matches.length === 0) {
          // No rule matched: still mark seen so re-scans stay cheap and a
          // later rule change does not resurrect history.
          seenKeys.add(key);
          state.seen.push({ key, block: event.blockNumber });
          continue;
        }
        seenKeys.add(key);
        state.seen.push({ key, block: event.blockNumber });
        for (const match of matches) {
          const alert = this.buildAlert(event, match.rule.id, match.whale);
          for (const ready of this.batcher.offer(alert)) {
            report.alertsDelivered += await this.deliver(ready, report);
          }
        }
      }
      state.lastBlock = Math.max(state.lastBlock, block);
      this.prune(state);
      await this.store.save(state);
    }

    for (const ready of this.batcher.flushExpired()) {
      report.alertsDelivered += await this.deliver(ready, report);
    }
    return report;
  }

  /** Deliver any alerts still held by the digest batcher (e.g. at shutdown). */
  async flushDigests(): Promise<number> {
    const report: PollReport = {
      headBlock: this.state?.lastBlock ?? 0,
      fromBlock: 0,
      logsSeen: 0,
      skipped: [],
      duplicatesSuppressed: 0,
      alertsDelivered: 0,
      sinkErrors: [],
    };
    let delivered = 0;
    for (const ready of this.batcher.flushAll()) {
      delivered += await this.deliver(ready, report);
    }
    return delivered;
  }

  private prune(state: CheckpointState): void {
    const floor = state.lastBlock - this.rescanWindow;
    state.seen = state.seen.filter((e) => e.block > floor);
  }

  private async deliver(alert: Alert, report: PollReport): Promise<number> {
    let delivered = 0;
    for (const sink of this.sinks) {
      try {
        await sink.deliver(alert);
        delivered = 1;
      } catch (err) {
        const message = `sink ${sink.name} failed for alert ${alert.event.txHash}: ${String(err)}`;
        report.sinkErrors.push(message);
        this.onError(message);
      }
    }
    return delivered;
  }

  private buildAlert(event: DecodedEvent, ruleId: string, whale: boolean): Alert {
    const token = this.tokens[event.contract];
    const amount =
      event.value !== undefined && token !== undefined
        ? formatAmount(event.value, token)
        : undefined;
    const short = (a?: string) => (a === undefined ? "?" : `${a.slice(0, 8)}…${a.slice(-4)}`);
    let summary: string;
    if (event.kind === "Transfer") {
      summary = `Transfer ${amount ?? `${event.value?.toString() ?? "?"} base units`} ${short(event.from)} -> ${short(event.to)} (block ${event.blockNumber})`;
    } else if (event.kind === "Approval") {
      summary = `Approval ${amount ?? `${event.value?.toString() ?? "?"} base units`} owner ${short(event.from)} spender ${short(event.to)} (block ${event.blockNumber})`;
    } else {
      summary = `Unknown event ${event.topic0 ?? ""} on ${short(event.contract)} (block ${event.blockNumber})`;
    }
    return {
      ruleId,
      severity: whale ? "whale" : "normal",
      event,
      ...(amount !== undefined ? { amount } : {}),
      summary,
      detectedAt: new Date(this.clock()).toISOString(),
    };
  }
}
