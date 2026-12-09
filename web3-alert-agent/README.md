# Web3 Alert Agent — EVM contract-event monitoring with checkpointed dedupe

A contract-event alert agent for EVM chains. It polls JSON-RPC `eth_getLogs` for watched contracts, decodes ERC-20 `Transfer`/`Approval` logs (plus a generic fallback for unknown events), applies alert rules, and delivers alerts to console, JSONL file, and webhook sinks — with checkpointing so restarts and chain reorgs never double-alert or silently miss events.

TypeScript, zero runtime dependencies, runs fully offline against a scripted mock RPC (no API keys, no network in tests/demo/eval). MIT licensed.

## Architecture

```
poll ──► decode ──► rules ──► dedupe + checkpoint ──► sinks
 │          │          │              │                  ├─ JSONL file (persisted first)
 │          │          │              │                  ├─ console
 │          │          │              │                  └─ webhook (timeout + retries)
 │          │          │              └─ re-scan window + (txHash, logIndex) set, atomic saves
 │          │          └─ watchlists, BigInt value thresholds, whale flag
 │          └─ Transfer / Approval / unknown-event fallback; malformed logs skipped with reasons
 └─ eth_blockNumber + eth_getLogs, bounded exponential-backoff retries on transient failures
```

Key properties:

- **No double alerts.** Every poll re-scans a trailing window (default 12 blocks) for reorg safety. Logs already alerted are suppressed by a persisted `(txHash, logIndex)` dedupe set. The checkpoint (last processed block + dedupe set) is saved atomically after each block (temp file + rename), so a crash loses at most the block in flight — which the re-scan re-covers.
- **No float money math.** Token amounts are `bigint` base units end-to-end. Thresholds compare BigInts; formatting is string math with per-token decimals.
- **Failures are isolated.** A malformed log is skipped with a recorded reason and never blocks the valid logs behind it. A dead webhook never loses an alert: the JSONL sink persists it first, and the webhook failure is logged. Transient RPC failures (429/5xx/network) retry with bounded backoff; malformed responses fail loudly instead of looping.
- **No alert spam.** Repeat alerts for the same rule inside a configurable window collapse into one digest alert.

## Run it

Requires Node ≥ 22.6 (TypeScript runs directly via type stripping; no build step).

```bash
npm test        # 18 unit tests (node:test)
npm run demo    # scripted offline scenario through the real pipeline
npm run eval    # 16 labelled scenarios -> precision / recall / duplicates / missed
npm run typecheck   # tsc --noEmit (needs devDependencies installed)
```

The demo walks through: a normal transfer (alerts), a whale transfer (alerts, highlighted), a below-threshold transfer (silent), a reorg replay of already-seen blocks (suppressed), and a transient HTTP 500 from the RPC (retried, then succeeds).

## Configuration

Rules and tokens are plain TypeScript objects; the RPC endpoint is any JSON-RPC URL (the demo swaps in a mock transport behind the same client interface):

```ts
import { AlertAgent } from "./src/agent.ts";
import { CheckpointStore } from "./src/checkpoint.ts";
import { parseAmount } from "./src/decode.ts";
import { HttpTransport, RpcClient } from "./src/rpc.ts";
import { ConsoleSink, JsonlSink, WebhookSink } from "./src/sinks.ts";

const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";

const agent = new AlertAgent(
  {
    rules: [
      {
        id: "usdc-transfers-100",
        eventTypes: ["Transfer"],
        contracts: [USDC],
        minValue: parseAmount("100", 6),       // >= 100 USDC, BigInt base units
        whaleValue: parseAmount("100000", 6),  // flag as whale
      },
      {
        id: "watch-treasury",
        watch: { match: "either", addresses: ["0xYourTreasuryAddress"] },
      },
    ],
    tokens: { [USDC]: { symbol: "USDC", decimals: 6 } },
    rescanWindow: 12,        // blocks re-scanned each poll (reorg safety)
    digestWindowMs: 60_000,  // batch same-rule alerts into digests
  },
  {
    client: new RpcClient(new HttpTransport("https://your-rpc-endpoint")),
    store: new CheckpointStore("./state/checkpoint.json"),
    sinks: [
      new JsonlSink("./state/alerts.jsonl"),
      new ConsoleSink(),
      new WebhookSink("https://your-webhook"),
    ],
  },
);

await agent.init();
await agent.pollOnce(); // call on your own schedule, or loop with a delay
```

## Verified results

From actual runs of this repo (reproduce with the commands above):

- **Unit tests: 18/18 pass** — decoding (Transfer/Approval/generic/malformed), BigInt threshold boundary (inclusive at exactly the threshold, silent one base unit below), dedupe across re-polls, checkpoint resume across agent instances, atomic checkpoint writes with loud failure on corrupt state, retry/backoff behaviour, webhook-failure fallback to JSONL, digest batching.
- **Eval: 16/16 scenarios pass; alert precision 100% (14/14), recall 100% (14/14), duplicate alerts 0, missed events 0.** Scenarios cover each rule type, threshold boundaries, watchlist hits/misses, malformed logs, reorg replay, RPC failure recovery, restart-resume, webhook fallback, and digest batching.
- **Typecheck: clean** under `strict` + `exactOptionalPropertyTypes` + `noUncheckedIndexedAccess`.

Honest caveat: these numbers prove the pipeline mechanics against a scripted mock chain. The scenarios are labelled by the same author as the agent, so 100% here means "behaves as specified on the cases tested", not "proven against every live-chain edge case".

## Limitations

- **Polling latency.** Alerts arrive on the poll cadence, not per-block. WebSocket `eth_subscribe` would cut latency but adds connection management; polling is the reliable baseline.
- **Public RPC limits.** Free endpoints rate-limit and cap `eth_getLogs` block ranges (often 2k–10k blocks, sometimes far less). Wide initial lookbacks need chunked range queries against a provider that allows them; this demo scans the configured window only.
- **Reorg safety is a fixed window, not finality.** The 12-block re-scan absorbs shallow reorgs. A deeper reorg can still rewrite history the agent already alerted on; production systems wait for confirmation depth or finalized blocks before alerting on high-value events.
- **No mempool or MEV detection.** Only mined logs are seen. Pending-transaction monitoring is a different data source.
- **Token decimals are configuration, not discovery.** Amounts format correctly only for tokens listed in `tokens` with the right decimals; unlisted tokens alert in raw base units. A production version would read `decimals()`/`symbol()` on-chain and cache them.
- **Single-process state.** The checkpoint is one JSON file — right-sized for a single watcher, not for multi-instance deployments (use a database with transactional dedupe there).
- **Delivery is at-least-once per sink, not acknowledged.** Webhook retries are bounded; there is no alert acknowledgement/escalation loop (paging a human who must confirm) — that belongs in the receiving system.

## Production path

WebSocket subscriptions with polling fallback, a provider with archive access for backfills, confirmation-depth gating per rule value, on-chain token metadata discovery, database-backed dedupe for horizontal scaling, and acknowledgement/escalation on the receiving side.

## License

MIT — see [LICENSE](./LICENSE).
