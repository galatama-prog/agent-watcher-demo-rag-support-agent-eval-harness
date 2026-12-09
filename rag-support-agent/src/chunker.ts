// Markdown-aware chunking: split on headings, then pack paragraphs into
// bounded chunks. Each chunk keeps its heading path for citations.

import { tokenize } from "./tokenize.ts";
import type { Chunk, SourceDoc } from "./types.ts";

const MAX_CHARS = 700;

interface Section {
  headingPath: string;
  paragraphs: string[];
}

function splitSections(doc: SourceDoc): Section[] {
  const sections: Section[] = [];
  let current: Section = { headingPath: doc.title, paragraphs: [] };
  let para: string[] = [];

  const flushPara = () => {
    const text = para.join(" ").trim();
    if (text) current.paragraphs.push(text);
    para = [];
  };
  const flushSection = () => {
    flushPara();
    if (current.paragraphs.length > 0) sections.push(current);
  };

  for (const rawLine of doc.text.split("\n")) {
    const line = rawLine.trim();
    if (line.startsWith("# ")) continue; // title line
    if (line.startsWith("## ")) {
      flushSection();
      current = {
        headingPath: `${doc.title} > ${line.slice(3).trim()}`,
        paragraphs: [],
      };
      continue;
    }
    if (line === "") {
      flushPara();
      continue;
    }
    para.push(line);
  }
  flushSection();
  return sections;
}

/** Split one long paragraph into sentence-sized pieces under the cap. */
function splitLong(text: string): string[] {
  if (text.length <= MAX_CHARS) return [text];
  const sentences = text.match(/[^.!?]+[.!?]+/g) ?? [text];
  const pieces: string[] = [];
  let buf = "";
  for (const s of sentences) {
    if ((buf + s).length > MAX_CHARS && buf) {
      pieces.push(buf.trim());
      buf = s;
    } else {
      buf += s;
    }
  }
  if (buf.trim()) pieces.push(buf.trim());
  return pieces;
}

export function chunkDoc(doc: SourceDoc): Chunk[] {
  const chunks: Chunk[] = [];
  let n = 0;
  for (const section of splitSections(doc)) {
    let buf = "";
    const emit = (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      n += 1;
      chunks.push({
        id: `${doc.slug}#${n}`,
        docSlug: doc.slug,
        docTitle: doc.title,
        headingPath: section.headingPath,
        text: trimmed,
        terms: tokenize(`${section.headingPath} ${trimmed}`),
      });
    };
    for (const paragraph of section.paragraphs) {
      for (const piece of splitLong(paragraph)) {
        if ((buf + " " + piece).length > MAX_CHARS && buf) {
          emit(buf);
          buf = piece;
        } else {
          buf = buf ? `${buf} ${piece}` : piece;
        }
      }
    }
    emit(buf);
  }
  return chunks;
}

export function chunkCorpus(docs: SourceDoc[]): Chunk[] {
  return docs.flatMap(chunkDoc);
}
