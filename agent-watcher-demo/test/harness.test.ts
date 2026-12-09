import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_PROFILE, scoreListing } from "../src/gates.ts";
import { diffListings } from "../src/state.ts";
import { withRetry, withTimeout } from "../src/tools.ts";
import type { Listing } from "../src/types.ts";
import { validateModelStep } from "../src/validate.ts";

const base: Listing = {
  id: "x1",
  title: "Role",
  source: "test",
  location: "Worldwide",
  pay: { kind: "hourly", min: 20, max: 30 },
  stack: ["python"],
  postedAt: "2026-12-06",
  url: "https://example.com/x1",
};

test("validator accepts a well-formed tool call", () => {
  const r = validateModelStep({ action: "tool_call", tool: "fetch_listings", args: {} });
  assert.equal(r.ok, true);
});

test("validator rejects unknown tools and bad shapes", () => {
  assert.equal(validateModelStep({ action: "tool_call", tool: "delete_all", args: {} }).ok, false);
  assert.equal(validateModelStep({ action: "call_tool" }).ok, false);
  assert.equal(validateModelStep("fetch please").ok, false);
  assert.equal(validateModelStep({ action: "final", summary: "" }).ok, false);
});

test("gates pass a fresh, eligible, paid, matching listing", () => {
  const g = scoreListing(base, DEFAULT_PROFILE, "2026-12-07");
  assert.equal(g.pass, true);
  assert.ok(g.score > 0);
});

test("gates reject revenue-share, US-only, and stale listings with reasons", () => {
  const rev = scoreListing({ ...base, pay: { kind: "revenue_share" } }, DEFAULT_PROFILE, "2026-12-07");
  assert.equal(rev.pass, false);
  assert.ok(rev.reasons.some((r) => r.includes("revenue-share")));

  const us = scoreListing({ ...base, location: "US only" }, DEFAULT_PROFILE, "2026-12-07");
  assert.equal(us.pass, false);

  const stale = scoreListing({ ...base, postedAt: "2026-11-01" }, DEFAULT_PROFILE, "2026-12-07");
  assert.equal(stale.pass, false);
  assert.ok(stale.reasons.some((r) => r.includes("stale")));
});

test("diff reports new, changed, and removed listings", () => {
  const prev = { x1: base, x2: { ...base, id: "x2" } };
  const current = [{ ...base, pay: { kind: "hourly", min: 25, max: 35 } as const }, { ...base, id: "x3" }];
  const d = diffListings(prev, current);
  assert.deepEqual(d.newListings.map((l) => l.id), ["x3"]);
  assert.deepEqual(d.changedListings.map((c) => c.after.id), ["x1"]);
  assert.deepEqual(d.removedIds, ["x2"]);
});

test("withTimeout rejects slow work", async () => {
  await assert.rejects(withTimeout(new Promise((r) => setTimeout(r, 200)), 20, "slow"), /timed out/);
});

test("withRetry recovers from a transient failure", async () => {
  let attempts = 0;
  const r = await withRetry(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("transient");
    return "ok";
  }, 2, "flaky");
  assert.equal(r.value, "ok");
  assert.equal(r.retriesUsed, 1);
});
