import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeLog, formatAmount, parseAmount } from "../src/decode.ts";
import { approvalLog, transferLog, unknownLog } from "../src/mock-rpc.ts";
import { matchRules } from "../src/rules.ts";
import type { AlertRule } from "../src/types.ts";

const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const ALICE = "0x1111111111111111111111111111111111111111";
const BOB = "0x2222222222222222222222222222222222222222";

test("decodes an ERC-20 Transfer with BigInt value", () => {
  const log = transferLog({ contract: USDC, from: ALICE, to: BOB, value: 250_500_000n, blockNumber: 7, logIndex: 3 });
  const result = decodeLog(log);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.event.kind, "Transfer");
  assert.equal(result.event.from, ALICE);
  assert.equal(result.event.to, BOB);
  assert.equal(result.event.value, 250_500_000n);
  assert.equal(result.event.blockNumber, 7);
  assert.equal(result.event.logIndex, 3);
});

test("decodes an ERC-20 Approval (owner -> spender)", () => {
  const log = approvalLog({ contract: USDC, owner: ALICE, spender: BOB, value: 10n ** 18n, blockNumber: 7 });
  const result = decodeLog(log);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.event.kind, "Approval");
  assert.equal(result.event.from, ALICE);
  assert.equal(result.event.to, BOB);
  assert.equal(result.event.value, 10n ** 18n);
});

test("unknown events fall back to generic decoding with raw material kept", () => {
  const topic0 = "0x" + "cd".repeat(32);
  const log = unknownLog({ contract: USDC, topic0, blockNumber: 7, data: "0x1234" });
  const result = decodeLog(log);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.event.kind, "Unknown");
  assert.equal(result.event.topic0, topic0);
  assert.equal(result.event.data, "0x1234");
  assert.equal(result.event.value, undefined);
});

test("malformed logs are skipped with a reason, never thrown", () => {
  const base = transferLog({ contract: USDC, from: ALICE, to: BOB, value: 1n, blockNumber: 7 });
  const cases: Array<[string, typeof base]> = [
    ["bad address", { ...base, address: "0x123" }],
    ["bad tx hash", { ...base, transactionHash: "0xzz" }],
    ["missing topics", { ...base, topics: [] }],
    ["bad topic shape", { ...base, topics: ["0x12"] }],
    ["odd-length data", { ...base, data: "0x123" }],
    ["short uint256", { ...base, data: "0x1234" }],
    ["unpadded address topic", { ...base, topics: [base.topics[0] as string, "0x" + "ff".repeat(32), base.topics[2] as string] }],
  ];
  for (const [name, log] of cases) {
    const result = decodeLog(log);
    assert.equal(result.ok, false, name);
    if (!result.ok) assert.ok(result.skipped.reason.length > 0, name);
  }
});

test("formatAmount uses string math and trims trailing zeros", () => {
  assert.equal(formatAmount(250_500_000n, { symbol: "USDC", decimals: 6 }), "250.5 USDC");
  assert.equal(formatAmount(100_000_000n, { symbol: "USDC", decimals: 6 }), "100 USDC");
  assert.equal(formatAmount(1n, { symbol: "USDC", decimals: 6 }), "0.000001 USDC");
  assert.equal(formatAmount(1_234_567_890_000_000_000n, { symbol: "ETH", decimals: 18 }), "1.23456789 ETH");
  assert.equal(formatAmount(42n, { symbol: "X", decimals: 0 }), "42 X");
});

test("parseAmount converts decimals to base units without floats", () => {
  assert.equal(parseAmount("100", 6), 100_000_000n);
  assert.equal(parseAmount("0.000001", 6), 1n);
  assert.equal(parseAmount("1250.5", 6), 1_250_500_000n);
  assert.throws(() => parseAmount("1.0000001", 6));
  assert.throws(() => parseAmount("abc", 6));
});

test("threshold boundary is inclusive and BigInt-exact", () => {
  const rule: AlertRule = { id: "r", minValue: parseAmount("100", 6) };
  const at = decodeLog(transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("100", 6), blockNumber: 1 }));
  const below = decodeLog(transferLog({ contract: USDC, from: ALICE, to: BOB, value: parseAmount("100", 6) - 1n, blockNumber: 1 }));
  assert.equal(at.ok && matchRules(at.event, [rule]).length, 1);
  assert.equal(below.ok && matchRules(below.event, [rule]).length, 0);
});

test("watchlist either/from/to matching", () => {
  const log = decodeLog(transferLog({ contract: USDC, from: ALICE, to: BOB, value: 1n, blockNumber: 1 }));
  assert.equal(log.ok, true);
  if (!log.ok) return;
  const either: AlertRule = { id: "e", watch: { match: "either", addresses: [BOB] } };
  const fromOnly: AlertRule = { id: "f", watch: { match: "from", addresses: [BOB] } };
  assert.equal(matchRules(log.event, [either]).length, 1);
  assert.equal(matchRules(log.event, [fromOnly]).length, 0);
});

test("a log matching no rule produces no match", () => {
  const log = decodeLog(transferLog({ contract: USDC, from: ALICE, to: BOB, value: 1n, blockNumber: 1 }));
  assert.equal(log.ok, true);
  if (!log.ok) return;
  const rule: AlertRule = { id: "approvals-only", eventTypes: ["Approval"] };
  assert.equal(matchRules(log.event, [rule]).length, 0);
});
