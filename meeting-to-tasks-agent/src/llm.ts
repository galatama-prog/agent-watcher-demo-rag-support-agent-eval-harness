import { RuleExtractor, type ExtractContext, type Extractor } from './extract.ts';
import { findDue } from './dates.ts';
import type { ExtractedItem, Utterance } from './types.ts';

/**
 * Where a real LLM plugs in. Implementations take a prompt and return
 * raw model text; the extractor below demands strict JSON and
 * schema-validates it before trusting a single field.
 */
export interface LLMAdapter {
  readonly name: string;
  complete(prompt: string): Promise<string>;
}

interface RawLLMItem {
  kind: unknown;
  text: unknown;
  owner?: unknown;
  due?: unknown;
  sourceLines: unknown;
}

function isRawLLMItem(value: unknown): value is RawLLMItem {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    (v.kind === 'action' || v.kind === 'decision') &&
    typeof v.text === 'string' &&
    v.text.trim().length > 0 &&
    Array.isArray(v.sourceLines) &&
    v.sourceLines.length > 0 &&
    v.sourceLines.every((s) => typeof s === 'string')
  );
}

/**
 * Deterministic offline stand-in for a real LLM. It "reads" the prompt's
 * transcript lines and emits JSON for first-person commitments and
 * explicit decisions only — deliberately narrower than the rule
 * extractor, the way a conservative model prompt might be.
 */
export class MockLLM implements LLMAdapter {
  readonly name = 'mock-llm';

  async complete(prompt: string): Promise<string> {
    const items: Array<Record<string, unknown>> = [];
    for (const line of prompt.split('\n')) {
      const match = /^(L\d+)\s+([^:]+):\s*(.*)$/.exec(line.trim());
      if (!match) continue;
      const [, id, speaker, text] = match as unknown as [string, string, string, string];
      const commitment = /\bI(?:'ll| will)\s+(.+)$/i.exec(text);
      const decided = /\bwe (?:decided|agreed) to\s+(.+)$/i.exec(text);
      if (commitment?.[1]) {
        items.push({
          kind: 'action',
          text: commitment[1].replace(/[.\s]+$/, ''),
          owner: speaker,
          sourceLines: [id],
        });
      } else if (decided?.[1]) {
        items.push({
          kind: 'decision',
          text: decided[1].replace(/[.\s]+$/, ''),
          sourceLines: [id],
        });
      }
    }
    return JSON.stringify({ items });
  }
}

export class LLMExtractor implements Extractor {
  readonly name = 'llm';
  /** Set when the last extract() fell back to rules, with the reason. */
  fallbackReason: string | undefined;

  private readonly adapter: LLMAdapter;
  private readonly fallback: Extractor;

  constructor(adapter: LLMAdapter, fallback: Extractor = new RuleExtractor()) {
    this.adapter = adapter;
    this.fallback = fallback;
  }

  extract(utterances: Utterance[], ctx: ExtractContext): ExtractedItem[] {
    // The Extractor interface is synchronous for the offline pipeline;
    // the mock adapter resolves immediately, so we drive it via a
    // pre-resolved cache. Real adapters should use extractAsync.
    throw new Error('LLMExtractor.extract is async-only; call extractAsync');
  }

  async extractAsync(
    utterances: Utterance[],
    ctx: ExtractContext,
  ): Promise<ExtractedItem[]> {
    this.fallbackReason = undefined;
    const prompt = [
      'Extract decisions and action items as JSON {"items":[...]}.',
      'Each item: {"kind":"action"|"decision","text":string,"owner"?:string,"due"?:string,"sourceLines":[string]}.',
      'Transcript:',
      ...utterances.map((u) => `${u.id} ${u.speaker}: ${u.text}`),
    ].join('\n');

    let raw: string;
    try {
      raw = await this.adapter.complete(prompt);
    } catch (error) {
      return this.fallBack(utterances, ctx, `adapter error: ${String(error)}`);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return this.fallBack(utterances, ctx, 'adapter returned non-JSON output');
    }

    const itemsField =
      typeof parsed === 'object' && parsed !== null
        ? (parsed as Record<string, unknown>).items
        : undefined;
    if (!Array.isArray(itemsField) || !itemsField.every(isRawLLMItem)) {
      return this.fallBack(utterances, ctx, 'adapter output failed schema validation');
    }

    const knownLines = new Set(utterances.map((u) => u.id));
    const items: ExtractedItem[] = [];
    let counter = 0;
    for (const rawItem of itemsField as RawLLMItem[]) {
      const sourceLines = rawItem.sourceLines as string[];
      if (!sourceLines.every((id) => knownLines.has(id))) {
        return this.fallBack(utterances, ctx, 'adapter cited unknown transcript lines');
      }
      counter += 1;
      const item: ExtractedItem = {
        id: `llm-item-${counter}`,
        kind: rawItem.kind as 'action' | 'decision',
        text: (rawItem.text as string).trim(),
        sourceLines,
        confidence: 0.85,
        extractor: this.adapter.name,
      };
      if (typeof rawItem.owner === 'string' && rawItem.owner.trim().length > 0) {
        item.owner = rawItem.owner.trim();
      }
      if (typeof rawItem.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawItem.due)) {
        item.due = rawItem.due;
      } else if (item.kind === 'action') {
        const dueMatch = findDue(item.text, ctx.meetingDate);
        if (dueMatch) item.due = dueMatch.due;
      }
      items.push(item);
    }
    return items;
  }

  private fallBack(
    utterances: Utterance[],
    ctx: ExtractContext,
    reason: string,
  ): ExtractedItem[] {
    this.fallbackReason = reason;
    return this.fallback.extract(utterances, ctx);
  }
}
