import type { GateResult, Listing } from "./types.ts";

// Scoring gates: a listing is only queued when every gate passes.
// Each gate writes its reason, so a rejection is always explainable.

export interface Profile {
  eligibleLocations: string[]; // lowercase substrings
  stack: string[]; // lowercase
  maxAgeDays: number;
}

export const DEFAULT_PROFILE: Profile = {
  eligibleLocations: ["worldwide", "anywhere", "asia", "indonesia"],
  stack: ["python", "typescript", "javascript", "node", "openai", "apis", "mcp", "n8n", "agents"],
  maxAgeDays: 7,
};

export function scoreListing(listing: Listing, profile: Profile, runDate: string): GateResult {
  const reasons: string[] = [];
  let pass = true;

  const loc = listing.location.toLowerCase();
  if (profile.eligibleLocations.some((e) => loc.includes(e))) {
    reasons.push(`location ok (${listing.location})`);
  } else {
    pass = false;
    reasons.push(`location rejected (${listing.location} not eligible)`);
  }

  if (listing.pay.kind === "hourly" || listing.pay.kind === "fixed") {
    reasons.push("pay stated");
  } else if (listing.pay.kind === "revenue_share") {
    pass = false;
    reasons.push("pay rejected (revenue-share, no upfront pay)");
  } else {
    pass = false;
    reasons.push("pay rejected (unstated)");
  }

  const ageDays = Math.floor((Date.parse(runDate) - Date.parse(listing.postedAt)) / 86_400_000);
  if (ageDays <= profile.maxAgeDays) {
    reasons.push(`fresh (${ageDays}d old)`);
  } else {
    pass = false;
    reasons.push(`stale (${ageDays}d old, gate is ${profile.maxAgeDays}d)`);
  }

  const overlap = listing.stack.map((s) => s.toLowerCase()).filter((s) => profile.stack.includes(s));
  if (overlap.length > 0) {
    reasons.push(`stack match (${overlap.join(", ")})`);
  } else {
    pass = false;
    reasons.push("stack rejected (no overlap)");
  }

  const score = pass ? Math.min(100, 60 + overlap.length * 10 + Math.max(0, 10 - ageDays)) : 0;
  return { id: listing.id, pass, score, reasons };
}
