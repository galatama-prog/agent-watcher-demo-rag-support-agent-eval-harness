// Scripted in-process mock RPC: the same RpcTransport interface the HTTP
// transport implements, so demo/eval/tests exercise the real client,
// retry, decode, rules, and checkpoint code with zero network.
//
// The script is a tiny chain: blocks keyed by number, each holding logs.
// Tests advance the head, inject transient failures on chosen call
// numbers, and replay blocks to simulate reorgs.

import { APPROVAL_TOPIC, TRANSFER_TOPIC } from "./decode.ts";
import { RpcError, type RpcTransport } from "./rpc.ts";
import type { RawLog } from "./types.ts";

export interface FailureInjection {
  /** 1-based index of the transport call that should fail. */
  onCall: number;
  kind: "http500" | "http429" | "network" | "malformed";
}

export class MockRpc implements RpcTransport {
  private readonly blocks = new Map<number, RawLog[]>();
  private head = 0;
  private callCount = 0;
  private readonly failures = new Map<number, FailureInjection["kind"]>();
  readonly calls: Array<{ method: string; params: unknown[] }> = [];

  constructor(failures: FailureInjection[] = []) {
    for (const f of failures) this.failures.set(f.onCall, f.kind);
  }

  addBlock(blockNumber: number, logs: RawLog[]): this {
    this.blocks.set(blockNumber, logs);
    if (blockNumber > this.head) this.head = blockNumber;
    return this;
  }

  setHead(blockNumber: number): void {
    this.head = blockNumber;
  }

  get headBlock(): number {
    return this.head;
  }

  async call(method: string, params: unknown[]): Promise<unknown> {
    this.callCount += 1;
    this.calls.push({ method, params });
    const failure = this.failures.get(this.callCount);
    if (failure !== undefined) {
      if (failure === "malformed") {
        throw new RpcError("malformed", "mock: malformed response");
      }
      if (failure === "network") {
        throw new RpcError("transient", "mock: network error");
      }
      throw new RpcError("transient", `mock: HTTP ${failure === "http500" ? 500 : 429}`, failure === "http500" ? 500 : 429);
    }
    if (method === "eth_blockNumber") {
      return "0x" + this.head.toString(16);
    }
    if (method === "eth_getLogs") {
      const filter = params[0] as { fromBlock: string; toBlock: string; address?: string[] };
      const from = Number(BigInt(filter.fromBlock));
      const to = Number(BigInt(filter.toBlock));
      const wanted =
        filter.address === undefined ? undefined : new Set(filter.address.map((a) => a.toLowerCase()));
      const logs: RawLog[] = [];
      for (let b = from; b <= to; b += 1) {
        for (const log of this.blocks.get(b) ?? []) {
          if (wanted === undefined || wanted.has(log.address.toLowerCase())) logs.push(log);
        }
      }
      return logs;
    }
    throw new RpcError("rpc", `mock: unsupported method ${method}`);
  }
}

// --- Log builders (deterministic fixtures shared by demo, eval, tests) ---

export function padAddress(address: string): string {
  return "0x" + "0".repeat(24) + address.slice(2).toLowerCase();
}

export function uint256Data(value: bigint): string {
  return "0x" + value.toString(16).padStart(64, "0");
}

let txCounter = 0;
/** Deterministic pseudo tx hash: 0x + 64 hex chars derived from a label. */
export function txHash(label: string): string {
  txCounter += 1;
  let h = 2166136261;
  const seed = `${label}:${txCounter}`;
  let out = "";
  for (let i = 0; i < 64; i += 1) {
    h ^= seed.charCodeAt(i % seed.length) + i;
    h = Math.imul(h, 16777619);
    out += ((h >>> 0) % 16).toString(16);
  }
  return "0x" + out;
}

export function transferLog(args: {
  contract: string;
  from: string;
  to: string;
  value: bigint;
  blockNumber: number;
  tx?: string;
  logIndex?: number;
}): RawLog {
  return {
    address: args.contract,
    topics: [TRANSFER_TOPIC, padAddress(args.from), padAddress(args.to)],
    data: uint256Data(args.value),
    blockNumber: "0x" + args.blockNumber.toString(16),
    transactionHash: args.tx ?? txHash("transfer"),
    logIndex: "0x" + (args.logIndex ?? 0).toString(16),
  };
}

export function approvalLog(args: {
  contract: string;
  owner: string;
  spender: string;
  value: bigint;
  blockNumber: number;
  tx?: string;
  logIndex?: number;
}): RawLog {
  return {
    address: args.contract,
    topics: [APPROVAL_TOPIC, padAddress(args.owner), padAddress(args.spender)],
    data: uint256Data(args.value),
    blockNumber: "0x" + args.blockNumber.toString(16),
    transactionHash: args.tx ?? txHash("approval"),
    logIndex: "0x" + (args.logIndex ?? 0).toString(16),
  };
}

export function unknownLog(args: {
  contract: string;
  topic0: string;
  blockNumber: number;
  tx?: string;
  logIndex?: number;
  data?: string;
}): RawLog {
  return {
    address: args.contract,
    topics: [args.topic0],
    data: args.data ?? "0x",
    blockNumber: "0x" + args.blockNumber.toString(16),
    transactionHash: args.tx ?? txHash("unknown"),
    logIndex: "0x" + (args.logIndex ?? 0).toString(16),
  };
}
