// JSON-RPC client over a pluggable transport.
//
// Retry policy: transient failures (HTTP 429/5xx, network errors, timeouts)
// retry with bounded exponential backoff. Malformed responses and JSON-RPC
// application errors never retry — retrying cannot fix them, and a loud
// failure beats a silent loop.

import type { RawLog, Sleep } from "./types.ts";
import { systemSleep } from "./types.ts";

export type RpcErrorKind = "transient" | "malformed" | "rpc";

export class RpcError extends Error {
  readonly kind: RpcErrorKind;
  readonly status?: number;
  constructor(kind: RpcErrorKind, message: string, status?: number) {
    super(message);
    this.name = "RpcError";
    this.kind = kind;
    if (status !== undefined) this.status = status;
  }
}

/** Transport performs one JSON-RPC call and resolves with the `result`. */
export interface RpcTransport {
  call(method: string, params: unknown[]): Promise<unknown>;
}

export interface HttpTransportOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class HttpTransport implements RpcTransport {
  private readonly url: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private nextId = 1;

  constructor(url: string, options: HttpTransportOptions = {}) {
    this.url = url;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async call(method: string, params: unknown[]): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method, params }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new RpcError("transient", `network error calling ${method}: ${String(err)}`);
    }
    if (response.status === 429 || response.status >= 500) {
      throw new RpcError("transient", `HTTP ${response.status} calling ${method}`, response.status);
    }
    if (!response.ok) {
      throw new RpcError("rpc", `HTTP ${response.status} calling ${method}`, response.status);
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new RpcError("malformed", `non-JSON response calling ${method}`);
    }
    if (typeof body !== "object" || body === null) {
      throw new RpcError("malformed", `unexpected response shape calling ${method}`);
    }
    const record = body as Record<string, unknown>;
    if (record.error !== undefined) {
      const e = record.error as Record<string, unknown>;
      throw new RpcError("rpc", `JSON-RPC error calling ${method}: ${String(e.message ?? e.code ?? "unknown")}`);
    }
    if (!("result" in record)) {
      throw new RpcError("malformed", `response missing result calling ${method}`);
    }
    return record.result;
  }
}

export interface RpcClientOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  sleep?: Sleep;
}

export class RpcClient {
  private readonly transport: RpcTransport;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly sleep: Sleep;

  constructor(transport: RpcTransport, options: RpcClientOptions = {}) {
    this.transport = transport;
    this.maxRetries = options.maxRetries ?? 3;
    this.baseDelayMs = options.baseDelayMs ?? 250;
    this.sleep = options.sleep ?? systemSleep;
  }

  private async callWithRetry(method: string, params: unknown[]): Promise<unknown> {
    let attempt = 0;
    for (;;) {
      try {
        return await this.transport.call(method, params);
      } catch (err) {
        const transient = err instanceof RpcError && err.kind === "transient";
        if (!transient || attempt >= this.maxRetries) throw err;
        await this.sleep(this.baseDelayMs * 2 ** attempt);
        attempt += 1;
      }
    }
  }

  async blockNumber(): Promise<number> {
    const result = await this.callWithRetry("eth_blockNumber", []);
    return parseHexQuantity(result, "eth_blockNumber");
  }

  async getLogs(fromBlock: number, toBlock: number, addresses?: string[]): Promise<RawLog[]> {
    const filter: Record<string, unknown> = {
      fromBlock: toHexQuantity(fromBlock),
      toBlock: toHexQuantity(toBlock),
    };
    if (addresses !== undefined && addresses.length > 0) filter.address = addresses;
    const result = await this.callWithRetry("eth_getLogs", [filter]);
    if (!Array.isArray(result)) {
      throw new RpcError("malformed", "eth_getLogs result is not an array");
    }
    return result as RawLog[];
  }
}

export function toHexQuantity(n: number): string {
  return "0x" + n.toString(16);
}

export function parseHexQuantity(value: unknown, what: string): number {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]+$/.test(value)) {
    throw new RpcError("malformed", `${what} returned a non-hex quantity: ${String(value)}`);
  }
  const n = Number(BigInt(value));
  if (!Number.isSafeInteger(n)) {
    throw new RpcError("malformed", `${what} quantity exceeds safe integer range`);
  }
  return n;
}
