import type { SubagentRunStatus } from "./types/messages.js";

/**
 * Read-only view of the payload a model request would carry right now.
 *
 * The renderer shows what is actually sent — ordered prompt sections, tool
 * declarations, and transcript rows — so the assembled architecture is
 * inspectable without reading files on disk. Nothing here is request state:
 * a snapshot is memory-only and is released when the session disposes.
 */

/** Coarse grouping used by the overview meter. */
export type ContextSegmentBucket = "prompt" | "tools" | "injected" | "conversation";

/** Fine-grained reason a segment exists. */
export type ContextSegmentKind =
  | "system-section"
  | "tool"
  | "user"
  | "assistant"
  | "thinking"
  | "tool-call"
  | "tool-output"
  | "custom";

/** Where a tool declaration comes from. */
export type ContextToolSource = "builtin" | "mcp" | "custom";

export interface ContextSegmentSummary {
  /** Stable within one snapshot; body reads address this id. */
  id: string;
  bucket: ContextSegmentBucket;
  kind: ContextSegmentKind;
  /** Short human label, e.g. section key or tool name. */
  label: string;
  /** Owning group: section key, tool source, or message role. */
  group?: string;
  /** Estimated tokens for this segment. Never a provider bill. */
  tokens: number;
  chars: number;
  /** Share of the payload that precedes this segment, 0..1. */
  startShare: number;
  /**
   * Rebuilt whenever the request is assembled, so a change here rewrites the
   * request prefix and invalidates provider prompt-cache reuse from this
   * offset onward.
   */
  volatile?: boolean;
  /** Redacted head of the body, so the list previews without a body read. */
  preview: string;
}

/** Provider-reported cache reuse from the last request that carried usage. */
export interface ContextCacheStats {
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens?: number;
  /** share of the prompt served from cache, 0..100. */
  rate?: number;
  /** message index the reading came from, newest first. */
  fromLatestResponse: boolean;
  /** True when the session has only one assistant reply so far. */
  firstTurn?: boolean;
}

/** A structural change between two consecutive model requests. */
export type ContextPayloadChangeKind = "tools" | "skills" | "memory" | "model";

export interface ContextPayloadChange {
  kind: ContextPayloadChangeKind;
  /** Names that appeared in this request. */
  added?: string[];
  /** Names that disappeared. */
  removed?: string[];
  /** Free-form note, e.g. "3 lines" for memory or the new model id. */
  detail?: string;
}

/** One request's worth of movement. */
export interface ContextPayloadChangeRound {
  /** Monotonic request counter for this session. */
  request: number;
  changes: ContextPayloadChange[];
}

/** Movement of the payload totals since the previous snapshot of this session. */
export interface ContextViewDelta {
  chars: number;
  tokens?: number;
  /** When the compared snapshot was captured. */
  since: string;
}

export interface ContextViewSnapshot {
  sessionId: string;
  snapshotId: string;
  capturedAt: string;
  /** Served model id, when the runtime knows it. */
  model?: string;
  contextWindow?: number;
  /** Estimated occupancy of the whole payload. */
  usedTokens: number;
  /** Total characters across every segment. */
  chars: number;
  segments: ContextSegmentSummary[];
  /** Cache reuse of the most recent request, as the provider reported it. */
  cache?: ContextCacheStats;
  /** Weighted cache reuse over every request in this session. */
  sessionCache?: ContextSessionCacheStats;
  /** Differences against the previous snapshot of this session, if any. */
  changes?: ContextSegmentChange[];
  /**
   * Head offset of the earliest change, 0..1. Everything behind it loses
   * provider prompt-cache reuse; absent when nothing moved.
   */
  cacheBreakShare?: number;
  /** Set when a previous snapshot existed but its bodies could not be compared. */
  comparedAt?: string;
  /** How much the payload grew or shrank since the previous snapshot. */
  delta?: ContextViewDelta;
  /**
   * What actually changed between the previous model request and this one:
   * tools, skills, injected memory, model. Captured at request time, not at
   * panel-open time, so the reading cannot mix several turns together.
   */
  payloadChanges?: ContextPayloadChange[];
  /**
   * The most recent request changes, newest last. Kept short so a switch made
   * over several turns (one server off, another on) stays visible together.
   */
  payloadHistory?: ContextPayloadChangeRound[];
  /**
   * Delegates this session has spawned, newest last. A delegate runs in its
   * own context, so it never appears among the segments above; these numbers
   * are the only view the parent keeps of what it spent.
   */
  subagents?: ContextSubagentSummary[];
  /**
   * Delegates started during the current turn. The turn's own tally, so the
   * panel can answer "how many did this turn spawn" without the caller
   * filtering the list.
   */
  turnSubagents?: { count: number; agents: string[]; tokens?: number };
}

export interface ContextSegmentChange {
  kind: "added" | "removed" | "resized";
  label: string;
  bucket: ContextSegmentBucket;
  group?: string;
  tokensBefore?: number;
  tokensAfter?: number;
  /** Head offset where this change lands, 0..1. */
  startShare: number;
}

/** The part of a segment a later snapshot needs to detect movement. */
export interface ContextSegmentFingerprint {
  label: string;
  bucket: ContextSegmentBucket;
  group?: string;
  tokens: number;
  startShare: number;
}

export interface ContextSegmentPage {
  segmentId: string;
  text: string;
  totalChars: number;
  /** Present when more body remains; pass it back as `offset`. */
  nextOffset?: number;
}

export const CONTEXT_SEGMENT_PAGE_CHARS = 24_000;
/** Bodies are held once per session; anything larger is truncated. */
export const CONTEXT_SNAPSHOT_MAX_CHARS = 8 * 1024 * 1024;

/** A capability switch the user flipped, recorded as it happened. */
export type ContextLifecycleKind = "plugin" | "mcp" | "skill" | "tool";

export interface ContextLifecycleEvent {
  /** ISO timestamp of the click. */
  at: string;
  kind: ContextLifecycleKind;
  action: "on" | "off";
  /** Plugin id, MCP server id, or tool name. */
  name: string;
  /** Human label when one exists. */
  label?: string;
  /** Extra context, e.g. the scope an MCP server was switched to. */
  detail?: string;
}

/**
 * One delegate run as the parent knows it. A delegate's own context is not
 * kept after it settles, so this is the accounting the parent can still see:
 * which agent, which model, how many turns and calls, and what it cost.
 */
export interface ContextSubagentSummary {
  delegationId: string;
  agentName: string;
  modelId: string;
  /** `running` before settlement; afterwards the delegate's own outcome. */
  status: "running" | SubagentRunStatus | "stopped";
  startedAt: number;
  completedAt?: number;
  turns: number;
  toolCalls: number;
  /** Provider tokens this delegate spent, when it reported usage. */
  tokens?: number;
  /** In-memory context compactions the delegate needed. */
  compactions?: number;
  /** True when the delegate had to drop history without a summary. */
  degraded?: boolean;
  /** Characters in the report it handed back. */
  reportChars?: number;
  /** True when this run started during the turn that is running now. */
  currentTurn?: boolean;
}

/**
 * Cache reuse across every request this session has made.
 *
 * Weighted, not an average of per-turn percentages: a compaction turn that
 * rewrites the prefix costs real money, and it belongs in the total, while a
 * cheap run of hits should not be erased by it.
 */
export interface ContextSessionCacheStats {
  requests: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens?: number;
  /** cacheRead / (input + cacheRead), 0..100. */
  rate?: number;
}
