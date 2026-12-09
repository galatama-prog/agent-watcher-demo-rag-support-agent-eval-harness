import { readFile } from "node:fs/promises";
import type { Listing } from "./types.ts";

// Tool execution with timeout + bounded retry. Tools are the only way
// the agent touches the outside world, so failures are contained here.

export async function withTimeout<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export interface RetryResult<T> {
  value: T;
  retriesUsed: number;
}

export async function withRetry<T>(fn: () => Promise<T>, maxRetries: number, label: string): Promise<RetryResult<T>> {
  let lastError: Error | undefined;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return { value: await fn(), retriesUsed: attempt };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw new Error(`${label} failed after ${maxRetries + 1} attempts: ${lastError?.message}`);
}

// In production this calls a board API (REST/RSS/webhook). For the demo it
// reads a local feed file. `fault` lets evals inject transient failures.
export async function fetchListings(feedPath: string, fault?: { failuresLeft: number }): Promise<Listing[]> {
  if (fault && fault.failuresLeft > 0) {
    fault.failuresLeft -= 1;
    throw new Error("feed request failed (injected fault)");
  }
  const text = await readFile(feedPath, "utf8");
  const parsed = JSON.parse(text) as { listings?: unknown };
  if (!Array.isArray(parsed.listings)) {
    throw new Error(`malformed feed at ${feedPath}: expected { "listings": [...] }`);
  }
  return parsed.listings as Listing[];
}
