// Corpus loading from markdown fixtures.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SourceDoc } from "./types.ts";

export function loadCorpus(dir: string): SourceDoc[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((file) => {
      const text = readFileSync(join(dir, file), "utf8");
      const titleMatch = text.match(/^#\s+(.+)$/m);
      return {
        slug: file.replace(/\.md$/, ""),
        title: titleMatch ? titleMatch[1].trim() : file.replace(/\.md$/, ""),
        text,
      };
    });
}
