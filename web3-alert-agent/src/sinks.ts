// Alert sinks: console, JSONL file, webhook — plus digest batching.
//
// The agent delivers to sinks in order and isolates failures per sink: a
// dead webhook never loses the alert, because the JSONL sink (ordered
// first in the default wiring) has already persisted it.

import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { Alert, Clock, Sleep } from "./types.ts";
import { systemClock, systemSleep } from "./types.ts";

export interface AlertSink {
  readonly name: string;
  deliver(alert: Alert): Promise<void>;
}

export function alertToJson(alert: Alert): string {
  return JSON.stringify(alert, (_key, value: unknown) =>
    typeof value === "bigint" ? value.toString() : value,
  );
}

export class ConsoleSink implements AlertSink {
  readonly name = "console";
  private readonly write: (line: string) => void;
  constructor(write: (line: string) => void = (line) => console.log(line)) {
    this.write = write;
  }
  async deliver(alert: Alert): Promise<void> {
    const tag = alert.severity === "whale" ? "🐋 WHALE" : alert.severity === "digest" ? "📬 DIGEST" : "🔔";
    this.write(`${tag} [${alert.ruleId}] ${alert.summary}`);
  }
}

export class JsonlSink implements AlertSink {
  readonly name = "jsonl";
  private readonly path: string;
  constructor(path: string) {
    this.path = path;
  }
  async deliver(alert: Alert): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    await appendFile(this.path, alertToJson(alert) + "\n", "utf8");
  }
}

export interface WebhookSinkOptions {
  timeoutMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  sleep?: Sleep;
  fetchImpl?: typeof fetch;
}

export class WebhookSink implements AlertSink {
  readonly name = "webhook";
  private readonly url: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly sleep: Sleep;
  private readonly fetchImpl: typeof fetch;

  constructor(url: string, options: WebhookSinkOptions = {}) {
    this.url = url;
    this.timeoutMs = options.timeoutMs ?? 5_000;
    this.maxRetries = options.maxRetries ?? 2;
    this.baseDelayMs = options.baseDelayMs ?? 200;
    this.sleep = options.sleep ?? systemSleep;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async deliver(alert: Alert): Promise<void> {
    let attempt = 0;
    for (;;) {
      try {
        const response = await this.fetchImpl(this.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: alertToJson(alert),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (response.ok) return;
        if (response.status !== 429 && response.status < 500) {
          throw new Error(`webhook rejected alert with HTTP ${response.status}`);
        }
        throw new Error(`webhook transient HTTP ${response.status}`);
      } catch (err) {
        if (attempt >= this.maxRetries) throw err;
        await this.sleep(this.baseDelayMs * 2 ** attempt);
        attempt += 1;
      }
    }
  }
}

/**
 * Batches repeat alerts for the same rule inside a time window into one
 * digest alert. The first alert in a window is held too: if nothing else
 * arrives it flushes as itself; if more arrive, one digest replaces them.
 * flush() is called by the agent at the end of each poll and is safe to
 * call any time; windows are driven by the injected clock.
 */
export class DigestBatcher {
  private readonly windowMs: number;
  private readonly clock: Clock;
  private pending = new Map<string, { firstAt: number; alerts: Alert[] }>();

  constructor(windowMs: number, clock: Clock = systemClock) {
    this.windowMs = windowMs;
    this.clock = clock;
  }

  /** Returns alerts ready to deliver now (usually none while a window is open). */
  offer(alert: Alert): Alert[] {
    if (this.windowMs <= 0) return [alert];
    const now = this.clock();
    const ready = this.flushExpired(now);
    const bucket = this.pending.get(alert.ruleId);
    if (bucket === undefined) {
      this.pending.set(alert.ruleId, { firstAt: now, alerts: [alert] });
    } else {
      bucket.alerts.push(alert);
    }
    return ready;
  }

  flushExpired(now: number = this.clock()): Alert[] {
    const ready: Alert[] = [];
    for (const [ruleId, bucket] of this.pending) {
      if (now - bucket.firstAt >= this.windowMs) {
        ready.push(collapse(bucket.alerts));
        this.pending.delete(ruleId);
      }
    }
    return ready;
  }

  flushAll(): Alert[] {
    const ready = [...this.pending.values()].map((bucket) => collapse(bucket.alerts));
    this.pending.clear();
    return ready;
  }
}

function collapse(alerts: Alert[]): Alert {
  const first = alerts[0] as Alert;
  if (alerts.length === 1) return first;
  return {
    ...first,
    severity: "digest",
    summary: `${alerts.length} alerts for rule ${first.ruleId} in digest window (latest: ${alerts[alerts.length - 1]?.summary ?? ""})`,
    digestCount: alerts.length,
    digestTxHashes: alerts.map((a) => a.event.txHash),
  };
}
