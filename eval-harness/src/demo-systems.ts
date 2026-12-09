/**
 * Two demo systems under test.
 *
 * v1 is a small keyword-routed support bot. v2 is a "prompt update"
 * variant. v2's regressions are SEEDED FOR DEMONSTRATION so the diff has
 * something real to catch:
 *   1. v2 drops citations on billing/refund answers (citation regression).
 *   2. v2 merges the "refund-request" label into "billing" (exact-match
 *      regression on refund classification cases).
 *   3. v2 truncates the password-reset answer, losing the "expires in
 *      1 hour" fact (key-fact regression).
 * v2 also genuinely improves two cases v1 misses:
 *   - it understands "download my data" as an export request, and
 *   - it classifies feature requests phrased as wishes correctly.
 */

import type { EvalCase, SystemUnderTest } from "./types.ts";

interface QaEntry {
  keywords: string[];
  answer: string;
  citations: string[];
  topic: string;
}

const KB: QaEntry[] = [
  { topic: "refunds", keywords: ["refund"], answer: "You can request a refund within 30 days of the charge, and the money goes back to your original payment method.", citations: ["refunds"] },
  { topic: "password", keywords: ["password"], answer: "Use the reset link we email you; the link expires in 1 hour, so request a new email if it lapses.", citations: ["password"] },
  { topic: "2fa", keywords: ["two-factor", "two factor", "2fa", "authentication"], answer: "Open Settings, scan the QR code with your authenticator app, then save your backup codes somewhere safe.", citations: ["security-2fa"] },
  { topic: "api-keys", keywords: ["api key", "rotate"], answer: "Create a new key first; the old key stays active while you deploy, then revoke the old one.", citations: ["api-keys"] },
  { topic: "webhooks", keywords: ["webhook"], answer: "We retry failed deliveries with exponential backoff, up to 5 attempts over 24 hours.", citations: ["webhooks"] },
  { topic: "exports", keywords: ["export", "csv"], answer: "Go to Settings and choose Export to download a CSV of your data.", citations: ["exports"] },
  { topic: "plans", keywords: ["projects", "starter"], answer: "The Starter plan includes 5 projects; upgrade if you need more.", citations: ["plans"] },
  { topic: "subscriptions", keywords: ["cancel"], answer: "Cancel in Settings; access continues until the end of the billing period.", citations: ["subscriptions"] },
  { topic: "billing", keywords: ["invoice"], answer: "Invoices live on the billing page; each invoice can be downloaded as a PDF.", citations: ["billing"] },
  { topic: "sso", keywords: ["sso", "single sign-on", "saml"], answer: "Yes, SSO via SAML is available on the Enterprise plan for team accounts.", citations: ["sso"] },
];

export const KNOWN_SOURCES = new Set(KB.flatMap((e) => e.citations));
export const LABELS = ["billing", "refund-request", "account", "technical", "feature-request"];

function answerQa(input: string, variant: "v1" | "v2"): unknown {
  const text = input.toLowerCase();
  // v2 understands "download my data" as an export request; v1 does not.
  const extraKeywords: Record<string, string[]> = variant === "v2" ? { exports: ["download my data"] } : {};
  for (const entry of KB) {
    const keywords = [...entry.keywords, ...(extraKeywords[entry.topic] ?? [])];
    if (keywords.some((k) => text.includes(k))) {
      let answer = entry.answer;
      let citations = [...entry.citations];
      if (variant === "v2") {
        // Seeded regression 1: citations dropped on billing/refund topics.
        if (["refunds", "billing", "subscriptions", "plans"].includes(entry.topic)) citations = [];
        // Seeded regression 3: truncated password answer loses the expiry fact.
        if (entry.topic === "password") answer = "Use the reset link we email you to choose a new password.";
      }
      return { answer, citations };
    }
  }
  return { answer: "I could not find that in the help center. A support agent will follow up.", citations: [] };
}

function classify(input: string, variant: "v1" | "v2"): unknown {
  const text = input.toLowerCase();
  // Seeded regression 2: v2 merges refund-request into billing.
  if (text.includes("refund") || text.includes("money back")) {
    return { label: variant === "v2" ? "billing" : "refund-request" };
  }
  if (text.includes("charged") || text.includes("invoice") || text.includes("payment")) return { label: "billing" };
  // v2 improvement: wish-phrased feature requests classified correctly.
  if (variant === "v2" && (text.includes("would be great") || text.includes("add a") || text.includes("feature"))) {
    return { label: "feature-request" };
  }
  if (text.includes("feature")) return { label: "feature-request" };
  if (text.includes("log in") || text.includes("500") || text.includes("error") || text.includes("broken")) return { label: "technical" };
  return { label: "account" };
}

export const systemV1: SystemUnderTest = (input: string, evalCase: EvalCase) =>
  evalCase.task === "qa" ? answerQa(input, "v1") : classify(input, "v1");

export const systemV2: SystemUnderTest = (input: string, evalCase: EvalCase) =>
  evalCase.task === "qa" ? answerQa(input, "v2") : classify(input, "v2");
