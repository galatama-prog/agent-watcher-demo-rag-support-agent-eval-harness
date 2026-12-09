import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import type { ValidatedItem, WriteResult } from './types.ts';

export interface Sink {
  readonly name: string;
  write(item: ValidatedItem, idempotencyKey: string): Promise<WriteResult>;
}

/** Stable key: same normalized item + citations always maps to one task. */
export function idempotencyKey(item: ValidatedItem): string {
  const normalized = [
    item.kind,
    item.text.toLowerCase().replace(/\s+/g, ' ').trim(),
    (item.owner ?? '').toLowerCase(),
    item.due ?? '',
    [...item.sourceLines].sort().join(','),
  ].join('|');
  return createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

function result(
  item: ValidatedItem,
  sink: string,
  ok: boolean,
  duplicate: boolean,
  error?: string,
): WriteResult {
  const r: WriteResult = { itemId: item.id, sink, ok, duplicate };
  if (error !== undefined) r.error = error;
  return r;
}

/** Appends Markdown checklist lines; the idempotency key rides along as a comment. */
export class MarkdownChecklistSink implements Sink {
  readonly name = 'markdown';
  private readonly keys = new Set<string>();
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
    if (existsSync(filePath)) {
      const existing = readFileSync(filePath, 'utf8');
      for (const match of existing.matchAll(/<!-- key:([a-f0-9]+) -->/g)) {
        if (match[1]) this.keys.add(match[1]);
      }
    }
  }

  async write(item: ValidatedItem, key: string): Promise<WriteResult> {
    try {
      if (this.keys.has(key)) return result(item, this.name, true, true);
      const owner = item.owner ? ` (@${item.owner})` : '';
      const due = item.due ? ` — due ${item.due}` : '';
      const cites = item.sourceLines.join(', ');
      const line =
        item.kind === 'decision'
          ? `- Decision: ${item.text} [${cites}] <!-- key:${key} -->\n`
          : `- [ ] ${item.text}${owner}${due} [${cites}] <!-- key:${key} -->\n`;
      appendFileSync(this.filePath, line);
      this.keys.add(key);
      return result(item, this.name, true, false);
    } catch (error) {
      return result(item, this.name, false, false, String(error));
    }
  }
}

/** Appends one JSON object per line; dedupes by key across restarts. */
export class JsonlSink implements Sink {
  readonly name = 'jsonl';
  private readonly keys = new Set<string>();
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
    if (existsSync(filePath)) {
      for (const line of readFileSync(filePath, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
          const parsed = JSON.parse(line) as { key?: unknown };
          if (typeof parsed.key === 'string') this.keys.add(parsed.key);
        } catch {
          // Ignore corrupt lines; they do not block new writes.
        }
      }
    }
  }

  async write(item: ValidatedItem, key: string): Promise<WriteResult> {
    try {
      if (this.keys.has(key)) return result(item, this.name, true, true);
      const record = {
        key,
        kind: item.kind,
        text: item.text,
        owner: item.owner ?? null,
        due: item.due ?? null,
        sourceLines: item.sourceLines,
        confidence: item.confidence,
      };
      appendFileSync(this.filePath, `${JSON.stringify(record)}\n`);
      this.keys.add(key);
      return result(item, this.name, true, false);
    } catch (error) {
      return result(item, this.name, false, false, String(error));
    }
  }
}

export interface MockTaskRecord {
  key: string;
  title: string;
  owner: string | null;
  due: string | null;
  sourceLines: string[];
}

/**
 * In-process stand-in for an external task API (Todoist/Linear-style):
 * create is idempotent on the key, list returns everything created.
 * `failWhen` simulates API failures for isolation tests.
 */
export class MockTaskApiSink implements Sink {
  readonly name = 'task-api';
  readonly tasks = new Map<string, MockTaskRecord>();
  private readonly failWhen: (item: ValidatedItem) => boolean;

  constructor(failWhen: (item: ValidatedItem) => boolean = () => false) {
    this.failWhen = failWhen;
  }

  async write(item: ValidatedItem, key: string): Promise<WriteResult> {
    if (this.failWhen(item)) {
      return result(item, this.name, false, false, 'simulated task API failure (HTTP 503)');
    }
    if (this.tasks.has(key)) return result(item, this.name, true, true);
    this.tasks.set(key, {
      key,
      title: item.text,
      owner: item.owner ?? null,
      due: item.due ?? null,
      sourceLines: item.sourceLines,
    });
    return result(item, this.name, true, false);
  }

  list(): MockTaskRecord[] {
    return [...this.tasks.values()];
  }
}
