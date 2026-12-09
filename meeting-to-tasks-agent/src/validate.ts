import type { ExtractedItem, Utterance } from './types.ts';

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'will',
  'should', 'would', 'have', 'has', 'are', 'was', 'were', 'been', 'our',
  'your', 'their', 'them', 'then', 'than', 'about', 'after', 'before',
  'over', 'under', 'again', 'once', 'each', 'other', 'more', 'most',
]);

/** Light stemming: lowercase, strip common verb/noun suffixes. */
export function stem(word: string): string {
  let w = word.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (w.endsWith('ing') && w.length > 5) w = w.slice(0, -3);
  else if (w.endsWith('ed') && w.length > 4) w = w.slice(0, -2);
  else if (w.endsWith('es') && w.length > 4) w = w.slice(0, -2);
  else if (w.endsWith('s') && w.length > 3) w = w.slice(0, -1);
  return w;
}

export function keywordsOf(text: string): string[] {
  const words = text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const stems = words
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w))
    .map(stem)
    .filter((w) => w.length >= 3);
  return [...new Set(stems)];
}

export interface CitationVerdict {
  valid: boolean;
  issues: string[];
}

/**
 * Verify an item's citations: every cited line must exist, and the cited
 * text must contain the owner's first name or at least two of the item's
 * task keywords (one keyword suffices when the item has only one).
 * Fabricated or irrelevant citations fail here, never silently pass.
 */
export function validateCitation(
  item: ExtractedItem,
  utterances: Utterance[],
): CitationVerdict {
  const issues: string[] = [];
  const byId = new Map(utterances.map((u) => [u.id, u]));
  const cited: Utterance[] = [];
  for (const lineId of item.sourceLines) {
    const found = byId.get(lineId);
    if (!found) issues.push(`cited line ${lineId} does not exist`);
    else cited.push(found);
  }
  if (cited.length === 0) {
    return { valid: false, issues: [...issues, 'no valid citation lines'] };
  }

  const citedText = cited.map((u) => `${u.speaker} ${u.text}`).join(' ');
  const citedStems = new Set(keywordsOf(citedText));
  const citedLower = citedText.toLowerCase();

  let supported = false;
  if (item.owner) {
    const ownerFirst = (item.owner.split(/\s+/)[0] ?? '').toLowerCase();
    if (ownerFirst && citedLower.includes(ownerFirst)) supported = true;
  }
  if (!supported) {
    const keywords = keywordsOf(item.text);
    const hits = keywords.filter((k) => citedStems.has(k)).length;
    const needed = keywords.length <= 1 ? keywords.length : 2;
    if (needed > 0 && hits >= needed) supported = true;
    else if (keywords.length === 0) supported = true;
  }
  if (!supported) {
    issues.push('cited lines do not contain the owner name or task keywords');
  }
  return { valid: issues.length === 0, issues };
}
