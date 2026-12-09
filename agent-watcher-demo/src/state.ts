import { readFile, rename, writeFile } from "node:fs/promises";
import type { Listing, WatcherState } from "./types.ts";

// Change-only reporting: the digest is a diff against the last accepted
// state. No diff -> no digest -> silence is the report.

export async function loadState(path: string): Promise<WatcherState> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (err) {
    // A missing state file is a legitimate first run. Anything else
    // (permissions, IO errors) must fail loudly: silently resetting
    // state would re-report every listing as new on the next run.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { lastRunDate: null, seen: {} };
    }
    throw err;
  }
  const parsed = JSON.parse(raw) as WatcherState;
  if (typeof parsed !== "object" || parsed === null || typeof parsed.seen !== "object" || parsed.seen === null) {
    throw new Error(`corrupt watcher state at ${path}: expected { lastRunDate, seen }`);
  }
  return parsed;
}

export async function saveState(path: string, state: WatcherState): Promise<void> {
  // Atomic replace: a crash mid-write must not leave a truncated state
  // file behind (which loadState would then reject as corrupt).
  const tmp = `${path}.tmp-${process.pid}`;
  await writeFile(tmp, JSON.stringify(state, null, 2) + "\n", "utf8");
  await rename(tmp, path);
}

export interface Diff {
  newListings: Listing[];
  changedListings: { before: Listing; after: Listing }[];
  removedIds: string[];
}

function sameListing(a: Listing, b: Listing): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function diffListings(previous: Record<string, Listing>, current: Listing[]): Diff {
  const currentIds = new Set(current.map((l) => l.id));
  const newListings: Listing[] = [];
  const changedListings: { before: Listing; after: Listing }[] = [];
  for (const l of current) {
    const before = previous[l.id];
    if (before === undefined) newListings.push(l);
    else if (!sameListing(before, l)) changedListings.push({ before, after: l });
  }
  const removedIds = Object.keys(previous).filter((id) => !currentIds.has(id));
  return { newListings, changedListings, removedIds };
}
