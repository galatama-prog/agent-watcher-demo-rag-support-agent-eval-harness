// Alert rules: pure matching over decoded events.
//
// A log matching no rule produces no alert. Thresholds are inclusive
// (value >= minValue alerts) and compared as BigInt base units.

import type { AlertRule, DecodedEvent } from "./types.ts";

export interface RuleMatch {
  rule: AlertRule;
  whale: boolean;
}

export function matchRules(event: DecodedEvent, rules: AlertRule[]): RuleMatch[] {
  const matches: RuleMatch[] = [];
  for (const rule of rules) {
    if (rule.eventTypes !== undefined && !rule.eventTypes.includes(event.kind)) continue;
    if (rule.contracts !== undefined && !rule.contracts.includes(event.contract)) continue;
    if (rule.watch !== undefined) {
      const list = rule.watch.addresses;
      const fromHit = event.from !== undefined && list.includes(event.from);
      const toHit = event.to !== undefined && list.includes(event.to);
      const hit =
        rule.watch.match === "from" ? fromHit : rule.watch.match === "to" ? toHit : fromHit || toHit;
      if (!hit) continue;
    }
    if (rule.minValue !== undefined) {
      if (event.value === undefined || event.value < rule.minValue) continue;
    }
    const whale =
      rule.whaleValue !== undefined && event.value !== undefined && event.value >= rule.whaleValue;
    matches.push({ rule, whale });
  }
  return matches;
}

/** Normalise a rule at load time: lowercase every address once. */
export function normaliseRule(rule: AlertRule): AlertRule {
  return {
    ...rule,
    ...(rule.contracts !== undefined
      ? { contracts: rule.contracts.map((a) => a.toLowerCase()) }
      : {}),
    ...(rule.watch !== undefined
      ? {
          watch: {
            match: rule.watch.match,
            addresses: rule.watch.addresses.map((a) => a.toLowerCase()),
          },
        }
      : {}),
  };
}
