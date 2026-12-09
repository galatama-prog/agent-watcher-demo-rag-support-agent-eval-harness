/**
 * Text normalisation shared by graders and the mock judge.
 * Lowercases, strips punctuation, collapses whitespace, and applies a
 * small synonym map so "reset" matches "change" style paraphrases in a
 * limited, documented way.
 */

const SYNONYMS: Record<string, string> = {
  change: "reset",
  modify: "reset",
  update: "reset",
  "sign in": "log in",
  login: "log in",
  "log-in": "log in",
  purchase: "buy",
  cancel: "cancel",
  terminate: "cancel",
  remove: "delete",
  erase: "delete",
  refund: "refund",
  reimbursement: "refund",
  retries: "retry",
  retried: "retry",
  invoices: "invoice",
  download: "export",
  "two factor": "2fa",
  "two-factor": "2fa",
  mfa: "2fa",
};

export function normalize(text: string): string {
  let t = ` ${text.toLowerCase()} `;
  for (const [from, to] of Object.entries(SYNONYMS)) {
    t = t.split(from).join(to);
  }
  return t
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Fraction of expected facts present in the text after normalisation. */
export function factCoverage(text: string, expectedFacts: string[]): { found: string[]; missing: string[]; rate: number } {
  const haystack = ` ${normalize(text)} `;
  const found: string[] = [];
  const missing: string[] = [];
  for (const fact of expectedFacts) {
    if (haystack.includes(normalize(fact))) found.push(fact);
    else missing.push(fact);
  }
  return { found, missing, rate: expectedFacts.length === 0 ? 1 : found.length / expectedFacts.length };
}

/** Extract citation ids like [refunds#2] or [billing] from text. */
export function extractCitations(text: string): string[] {
  const matches = text.match(/\[([a-z0-9-]+(?:#[0-9]+)?)\]/gi) ?? [];
  return matches.map((m) => m.slice(1, -1).toLowerCase());
}
