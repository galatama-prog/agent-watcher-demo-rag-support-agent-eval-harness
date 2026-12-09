// Checkpoint persistence: last processed block + dedupe set.
//
// Saves are atomic (write temp file in the same directory, then rename), so
// a crash mid-save leaves either the old or the new state — never a torn
// file. A corrupt state file fails loudly instead of silently resetting,
// because a silent reset would re-alert history.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { CheckpointState } from "./types.ts";

export class CheckpointError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CheckpointError";
  }
}

export class CheckpointStore {
  private readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  async load(): Promise<CheckpointState | undefined> {
    let raw: string;
    try {
      raw = await readFile(this.path, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw new CheckpointError(`cannot read checkpoint: ${String(err)}`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new CheckpointError(`checkpoint at ${this.path} is not valid JSON; refusing to reset it`);
    }
    return validateState(parsed, this.path);
  }

  async save(state: CheckpointState): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp-${process.pid}`;
    await writeFile(tmp, JSON.stringify(state), "utf8");
    await rename(tmp, this.path);
  }
}

function validateState(value: unknown, path: string): CheckpointState {
  const bad = () => new CheckpointError(`checkpoint at ${path} has an unexpected shape; refusing to reset it`);
  if (typeof value !== "object" || value === null) throw bad();
  const record = value as Record<string, unknown>;
  if (typeof record.lastBlock !== "number" || !Number.isSafeInteger(record.lastBlock)) throw bad();
  if (!Array.isArray(record.seen)) throw bad();
  const seen: CheckpointState["seen"] = [];
  for (const entry of record.seen) {
    if (typeof entry !== "object" || entry === null) throw bad();
    const e = entry as Record<string, unknown>;
    if (typeof e.key !== "string" || typeof e.block !== "number") throw bad();
    seen.push({ key: e.key, block: e.block });
  }
  return { lastBlock: record.lastBlock, seen };
}

export function dedupeKey(txHash: string, logIndex: number): string {
  return `${txHash}:${logIndex}`;
}
