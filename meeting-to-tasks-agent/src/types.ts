export interface Utterance {
  /** Stable id based on the physical transcript line, e.g. "L7". */
  id: string;
  speaker: string;
  text: string;
  /** Optional clock timestamp as written, e.g. "09:31". */
  timestamp?: string;
  /** Physical 1-based line number in the source transcript. */
  line: number;
}

export type ItemKind = 'action' | 'decision';

export interface ExtractedItem {
  id: string;
  kind: ItemKind;
  /** Task text for actions, decision text for decisions. */
  text: string;
  /** Resolved owner full name for actions, when known. */
  owner?: string;
  /** True when the owner reference matched more than one person. */
  ownerAmbiguous?: boolean;
  /** ISO date (yyyy-mm-dd) when a due date was found. */
  due?: string;
  /** Transcript line ids this item was extracted from. */
  sourceLines: string[];
  /** 0..1 confidence from extraction signals. */
  confidence: number;
  /** Which extractor produced this item. */
  extractor: string;
}

export interface ValidatedItem extends ExtractedItem {
  citationValid: boolean;
  citationIssues: string[];
  /** Reasons this item was routed to the review queue (empty = task list). */
  reviewReasons: string[];
}

export interface Draft {
  meetingDate: string;
  speakers: string[];
  /** Items that cleared validation + confidence: ready to approve. */
  tasks: ValidatedItem[];
  /** Items needing a human look before they can be approved. */
  reviewQueue: ValidatedItem[];
  /** True when the LLM extractor fell back to the rule extractor. */
  extractorFallback?: string;
}

export interface WriteResult {
  itemId: string;
  sink: string;
  ok: boolean;
  duplicate: boolean;
  error?: string;
}

export interface AgentConfig {
  /** ISO date the meeting happened; anchors relative due dates. */
  meetingDate: string;
  /** Items below this confidence go to the review queue. Default 0.75. */
  confidenceThreshold?: number;
}
