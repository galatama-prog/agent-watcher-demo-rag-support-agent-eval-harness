import { readFile, writeFile } from "node:fs/promises";
import type { Listing, WatcherState } from "./types.ts";

// Change-only reporting: the digest is a diff against the last accepted
// state. No diff -> no digest -> silence is the report.

export async function loadState(path: string): Promise<WatcherState> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as WatcherState;
  } catch {
    return { lastRunDate: null, seen: {} };
  }
}

export async function saveState(path: string, state: WatcherState): Promise<void> {
  await writeFile(path, JSON.stringify(state, null, 2) + "\n", "utf8");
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
  const newListings = current.filter((l) => !(l.id in previous));
  const changedListings = current
    .filter((l) => l.id in previous && !sameListing(previous[l.id], l))
    .map((l) => ({ before: previous[l.id], after: l }));
  const removedIds = Object.keys(previous).filter((id) => !currentIds.has(id));
  return { newListings, changedListings, removedIds };
}
