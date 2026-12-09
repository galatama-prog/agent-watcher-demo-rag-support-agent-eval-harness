// Log decoding for ERC-20 Transfer/Approval plus a generic fallback.
//
// Every shape is validated before use. A malformed log is skipped with a
// recorded reason — one bad log must never crash the polling loop or block
// the valid logs behind it.

import type { DecodeResult, DecodedEvent, RawLog, SkippedLog, TokenInfo } from "./types.ts";

export const TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
export const APPROVAL_TOPIC =
  "0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925";

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const TOPIC_RE = /^0x[0-9a-fA-F]{64}$/;
const HASH_RE = /^0x[0-9a-fA-F]{64}$/;
const DATA_RE = /^0x(?:[0-9a-fA-F]{2})*$/;
const HEX_QTY_RE = /^0x[0-9a-fA-F]+$/;

function skip(reason: string, log?: RawLog): DecodeResult {
  const skipped: SkippedLog = { reason };
  if (log !== undefined) {
    if (typeof log.transactionHash === "string") skipped.txHash = log.transactionHash.toLowerCase();
    const idx = parseQty(log.logIndex);
    if (idx !== undefined) skipped.logIndex = idx;
  }
  return { ok: false, skipped };
}

function parseQty(value: unknown): number | undefined {
  if (typeof value !== "string" || !HEX_QTY_RE.test(value)) return undefined;
  const n = Number(BigInt(value));
  return Number.isSafeInteger(n) ? n : undefined;
}

function topicToAddress(topic: string): string | undefined {
  if (!TOPIC_RE.test(topic)) return undefined;
  // Indexed address: low 20 bytes; the high 12 bytes must be zero padding.
  if (!/^0x0{24}/.test(topic)) return undefined;
  return "0x" + topic.slice(26).toLowerCase();
}

export function decodeLog(log: RawLog): DecodeResult {
  if (typeof log !== "object" || log === null) return skip("log is not an object");
  if (typeof log.address !== "string" || !ADDRESS_RE.test(log.address)) {
    return skip("invalid contract address", log);
  }
  if (typeof log.transactionHash !== "string" || !HASH_RE.test(log.transactionHash)) {
    return skip("invalid transaction hash", log);
  }
  const blockNumber = parseQty(log.blockNumber);
  if (blockNumber === undefined) return skip("invalid block number", log);
  const logIndex = parseQty(log.logIndex);
  if (logIndex === undefined) return skip("invalid log index", log);
  if (!Array.isArray(log.topics) || log.topics.length === 0) {
    return skip("missing topics", log);
  }
  for (const topic of log.topics) {
    if (typeof topic !== "string" || !TOPIC_RE.test(topic)) {
      return skip("invalid topic shape", log);
    }
  }
  if (typeof log.data !== "string" || !DATA_RE.test(log.data)) {
    return skip("invalid data shape", log);
  }

  const base: DecodedEvent = {
    kind: "Unknown",
    contract: log.address.toLowerCase(),
    blockNumber,
    txHash: log.transactionHash.toLowerCase(),
    logIndex,
  };
  const topic0 = (log.topics[0] as string).toLowerCase();

  if (topic0 === TRANSFER_TOPIC || topic0 === APPROVAL_TOPIC) {
    const kind = topic0 === TRANSFER_TOPIC ? "Transfer" : "Approval";
    if (log.topics.length !== 3) return skip(`${kind} expects 3 topics`, log);
    const from = topicToAddress(log.topics[1] as string);
    const to = topicToAddress(log.topics[2] as string);
    if (from === undefined || to === undefined) {
      return skip(`${kind} indexed address topic malformed`, log);
    }
    if (log.data.length !== 66) return skip(`${kind} data is not one uint256 word`, log);
    return {
      ok: true,
      event: { ...base, kind, from, to, value: BigInt(log.data) },
    };
  }

  return {
    ok: true,
    event: {
      ...base,
      topic0,
      topics: log.topics.map((t) => t.toLowerCase()),
      data: log.data.toLowerCase(),
    },
  };
}

/** Format a base-unit amount with token decimals. String math only. */
export function formatAmount(value: bigint, token: TokenInfo): string {
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(token.decimals + 1, "0");
  const whole = digits.slice(0, digits.length - token.decimals) || "0";
  const frac = token.decimals === 0 ? "" : digits.slice(digits.length - token.decimals).replace(/0+$/, "");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}${frac ? "." + frac : ""} ${token.symbol}`;
}

/** Parse a human decimal amount (e.g. "1250.5") into base units. No floats. */
export function parseAmount(text: string, decimals: number): bigint {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (m === null) throw new Error(`invalid amount: ${text}`);
  const frac = (m[2] ?? "").padEnd(decimals, "0");
  if (frac.length > decimals) throw new Error(`amount ${text} exceeds ${decimals} decimals`);
  return BigInt(m[1] as string) * 10n ** BigInt(decimals) + BigInt(frac || "0");
}
