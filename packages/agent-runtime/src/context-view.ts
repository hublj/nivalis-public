/**
 * Build the read-only context view for one session.
 *
 * The payload a provider receives has three parts in this order: system
 * prompt sections, tool declarations, then transcript rows. This module
 * renders exactly that order so the UI can show what sits at the head, the
 * middle, and the tail of every request. Nothing here mutates the agent; a
 * snapshot is derived state held in memory and released on close.
 */
import type { AgentMessage, AgentTool } from "@earendil-works/pi-agent-core";
import type { Api, Model } from "@earendil-works/pi-ai";
import {
  CONTEXT_SEGMENT_PAGE_CHARS,
  CONTEXT_SNAPSHOT_MAX_CHARS,
  type ContextCacheStats,
  type ContextPayloadChange,
  type ContextPayloadChangeRound,
  type ContextViewDelta,
  type ContextSegmentChange,
  type ContextSegmentFingerprint,
  type ContextSegmentKind,
  type ContextSegmentPage,
  type ContextSegmentSummary,
  type ContextSubagentSummary,
  type ContextToolSource,
  type ContextViewSnapshot,
} from "@xueer/shared";
import { TOOL_ACTIVATION_SECTION } from "./fixed-tool-declarations.js";
import { ESTIMATED_TEXT_CHARS_PER_TOKEN, estimateContextTokens } from "./pi-runtime-estimates.js";

const PREVIEW_CHARS = 320;
/** A segment counts as moved only when it shed or gained this much weight. */
const RESIZE_MIN_TOKENS = 20;
const RESIZE_MIN_SHARE = 0.05;

export interface ContextViewInput {
  sessionId: string;
  messages: readonly AgentMessage[];
  tools: readonly AgentTool[];
  model?: Model<Api>;
  /** Stable id for the snapshot; the caller owns uniqueness. */
  snapshotId: string;
  /** Injected clock, so tests stay deterministic. */
  now?: () => Date;
  /**
   * Where each tool declaration comes from. The runtime knows its own MCP and
   * plugin tool sets; this view must not guess from a name prefix.
   */
  resolveToolSource?: (toolName: string) => ContextToolSource;
  /** Previous snapshot's fingerprints, used to report what moved. */
  previous?: readonly ContextSegmentFingerprint[];
  /** When the previous snapshot was captured, if any. */
  previousCapturedAt?: string;
  /**
   * Movement between the two most recent model requests. Measured at request
   * time, so it never means "since the panel was opened".
   */
  requestDelta?: { chars: number; since?: string };
  /**
   * Memory block the runtime injected ahead of the user message this turn.
   * Split out so the panel can price it separately from what the user typed.
   */
  injectedMemory?: string;
}

export interface BuiltContextView {
  snapshot: ContextViewSnapshot;
  /** True when bodies hit the size ceiling and later segments lost their text. */
  truncated: boolean;
  readBody(segmentId: string, offset: number, limit?: number): ContextSegmentPage | undefined;
  release(): void;
}

type DraftSegment = {
  kind: ContextSegmentKind;
  label: string;
  group?: string;
  bucket: ContextSegmentSummary["bucket"];
  text: string;
  volatile?: boolean;
};

/**
 * Mixed-script token estimate: CJK carries roughly one token per character,
 * latin text about one per 3.5. Good enough for a share-of-payload figure;
 * the whole-payload total still anchors on provider usage.
 */
export function estimateMixedTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (const char of text) {
    if ((char.codePointAt(0) ?? 0) > 0x2e80) cjk++;
    else other++;
  }
  return Math.ceil(cjk + other / ESTIMATED_TEXT_CHARS_PER_TOKEN);
}

function slicePreview(text: string): string {
  const flat = text.length > PREVIEW_CHARS ? text.slice(0, PREVIEW_CHARS) : text;
  return flat.replace(/\s+/gu, " ").trim();
}

function blockText(content: unknown, options: { thinking?: boolean } = {}): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const type = Reflect.get(block, "type");
    if (type === "text") {
      const text = Reflect.get(block, "text");
      if (typeof text === "string") parts.push(text);
    } else if (type === "thinking") {
      const thinking = Reflect.get(block, "thinking");
      if (options.thinking && typeof thinking === "string") parts.push(thinking);
    } else if (type === "image") {
      parts.push("[image]");
    }
  }
  return parts.join("\n");
}

function toolSource(tool: AgentTool, resolve?: (name: string) => ContextToolSource): ContextToolSource {
  if (resolve) return resolve(tool.name);
  const server = Reflect.get(tool, "mcpServerId");
  return typeof server === "string" && server.length > 0 ? "mcp" : "builtin";
}

/** Declaration text as the provider sees it: name, description, schema. */
function toolDeclarationText(tool: AgentTool): string {
  const payload = {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  };
  try {
    return JSON.stringify(payload, null, 2);
  } catch {
    return `${tool.name}\n${tool.description}`;
  }
}

function draftSections(message: AgentMessage): DraftSegment[] {
  const sections = Reflect.get(message, "sections") as Record<string, string | null> | undefined;
  const drafts: DraftSegment[] = [];
  const content = blockText(Reflect.get(message, "content"));
  if (content.trim().length > 0) {
    drafts.push({
      kind: "system-section",
      label: "instructions",
      group: "system",
      bucket: "prompt",
      text: content,
    });
  }
  for (const [key, value] of Object.entries(sections ?? {})) {
    if (typeof value !== "string" || value.length === 0) continue;
    drafts.push({
      kind: "system-section",
      label: key,
      group: "system",
      bucket: "prompt",
      text: value,
      volatile: key === TOOL_ACTIVATION_SECTION,
    });
  }
  return drafts;
}

function messageDrafts(
  message: AgentMessage,
  index: number,
  injectedMemory?: string,
): DraftSegment[] {
  const role = message.role;
  if (role === "system") return draftSections(message);
  if (role === "user") {
    const text = blockText(Reflect.get(message, "content"));
    const injected = injectedMemory && injectedMemory.length > 0 && text.startsWith(injectedMemory)
      ? injectedMemory
      : undefined;
    if (injected !== undefined) {
      const rest = text.slice(injected.length).replace(/^\s+/u, "");
      const drafts: DraftSegment[] = [{
        kind: "custom",
        label: "memory",
        group: "injected",
        bucket: "injected",
        text: injected,
      }];
      if (rest.length > 0) {
        drafts.push({
          kind: "user",
          label: `user #${index + 1}`,
          group: "conversation",
          bucket: "conversation",
          text: rest,
        });
      }
      return drafts;
    }
    return [{
      kind: "user",
      label: `user #${index + 1}`,
      group: "conversation",
      bucket: "conversation",
      text,
    }];
  }
  if (role === "toolResult") {
    const name = Reflect.get(message, "toolName");
    return [{
      kind: "tool-output",
      label: typeof name === "string" ? name : `tool output #${index + 1}`,
      group: "conversation",
      bucket: "conversation",
      text: blockText(Reflect.get(message, "content")),
    }];
  }
  if (role === "assistant") {
    const drafts: DraftSegment[] = [];
    const content = Reflect.get(message, "content");
    const text = blockText(content, { thinking: true });
    if (text.trim().length > 0) {
      drafts.push({
        kind: "assistant",
        label: `assistant #${index + 1}`,
        group: "conversation",
        bucket: "conversation",
        text,
      });
    }
    if (Array.isArray(content)) {
      content.forEach((block, blockIndex) => {
        if (!block || typeof block !== "object") return;
        if (Reflect.get(block, "type") !== "toolCall") return;
        const name = Reflect.get(block, "name");
        const args = Reflect.get(block, "arguments");
        drafts.push({
          kind: "tool-call",
          label: typeof name === "string" ? name : `tool call #${index + 1}.${blockIndex + 1}`,
          group: "conversation",
          bucket: "conversation",
          text: `${String(name ?? "")}\n${safeStringify(args)}`,
        });
      });
    }
    return drafts;
  }
  const summary = Reflect.get(message, "summary");
  const fallback = blockText(Reflect.get(message, "content"))
    || (typeof summary === "string" ? summary : "");
  return [{
    kind: "custom",
    label: `${role} #${index + 1}`,
    group: "conversation",
    bucket: "conversation",
    text: fallback,
  }];
}

function safeStringify(value: unknown): string {
  if (value === undefined) return "";
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/**
 * Cache reuse from the newest assistant message that carried usage.
 *
 * The provider bills a reused prompt in `cacheRead` and only the new part in
 * `input`, so the share is read/(input+read). No usage means no reading.
 */
export function cacheStatsOf(
  messages: readonly AgentMessage[],
): ContextCacheStats | undefined {
  const assistantCount = messages.filter((message) => message.role === "assistant").length;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (message.role !== "assistant") continue;
    const usage = Reflect.get(message, "usage") as
      | { input?: unknown; cacheRead?: unknown; cacheWrite?: unknown }
      | undefined;
    if (!usage) continue;
    const input = typeof usage.input === "number" ? usage.input : 0;
    const cacheRead = typeof usage.cacheRead === "number" ? usage.cacheRead : 0;
    if (input === 0 && cacheRead === 0) continue;
    const prompt = input + cacheRead;
    return {
      inputTokens: input,
      cacheReadTokens: cacheRead,
      ...(typeof usage.cacheWrite === "number" ? { cacheWriteTokens: usage.cacheWrite } : {}),
      ...(prompt > 0 ? { rate: Math.round((cacheRead / prompt) * 100) } : {}),
      fromLatestResponse: index === messages.length - 1,
      firstTurn: assistantCount <= 1,
    };
  }
  return undefined;
}

/** Request-shape memory the caller owns, so it outlives a rebuilt runtime. */
export interface PayloadBaseline {
  signature?: PayloadSignature;
  changes?: ContextPayloadChange[];
  /** Request counter, so each recorded round can name itself. */
  request?: number;
  /** Recent rounds, newest last. */
  history?: ContextPayloadChangeRound[];
  /** Characters the previous model request carried. */
  lastRequestChars?: number;
  /** Growth of the payload between the two most recent requests. */
  lastRequestDeltaChars?: number;
  lastRequestDeltaTokens?: number;
}

export interface PayloadSignature {
  tools: readonly string[];
  skills: readonly string[];
  memoryLines: number;
  model: string;
}

/**
 * Compare two consecutive request signatures and name what moved.
 *
 * Captured before each model request, so the answer is always "what changed
 * since the last request" rather than "since the panel was last opened".
 */
export function diffPayloadSignatures(
  previous: PayloadSignature,
  current: PayloadSignature,
): ContextPayloadChange[] {
  const changes: ContextPayloadChange[] = [];
  const compare = (
    kind: ContextPayloadChange["kind"],
    before: readonly string[],
    after: readonly string[],
  ): void => {
    if (before.length === 0 && after.length === 0) return;
    const beforeSet = new Set(before);
    const afterSet = new Set(after);
    const added = after.filter((name) => !beforeSet.has(name));
    const removed = before.filter((name) => !afterSet.has(name));
    if (added.length === 0 && removed.length === 0) return;
    changes.push({
      kind,
      ...(added.length > 0 ? { added } : {}),
      ...(removed.length > 0 ? { removed } : {}),
    });
  };

  compare("tools", previous.tools, current.tools);
  compare("skills", previous.skills, current.skills);
  if (previous.memoryLines !== current.memoryLines) {
    const delta = current.memoryLines - previous.memoryLines;
    changes.push({
      kind: "memory",
      detail: String(current.memoryLines),
      ...(delta > 0 ? { added: [`+${delta}`] } : { removed: [`-${Math.abs(delta)}`] }),
    });
  }
  if (previous.model !== current.model) {
    changes.push({ kind: "model", detail: current.model });
  }
  return changes;
}

/** Total characters the transcript would send, without tokenising it. */
export function messageChars(messages: readonly AgentMessage[]): number {
  let total = 0;
  for (const message of messages) {
    const content = Reflect.get(message, "content");
    total += blockText(content, { thinking: true }).length;
    const sections = Reflect.get(message, "sections") as Record<string, string | null> | undefined;
    for (const value of Object.values(sections ?? {})) {
      if (typeof value === "string") total += value.length;
    }
  }
  return total;
}

/** The parts of a delegate record the payload view reports. */
export interface SubagentRecordLike {
  delegationId: string;
  agentName: string;
  modelId: string;
  status: ContextSubagentSummary["status"];
  startedAt: number;
  completedAt?: number;
  turns: number;
  toolCalls: number;
  result?: {
    usage?: { totalTokens?: number };
    contextCompactions?: number;
    contextDegraded?: boolean;
    report?: string;
  };
}

/**
 * Delegate accounting, oldest first.
 *
 * A delegate keeps its own context and discards it on settlement, so the
 * parent can only report what survives: who ran, on which model, how many
 * turns and calls, tokens, compactions, and report size.
 */
export function summarizeSubagents(
  records: readonly SubagentRecordLike[],
): ContextSubagentSummary[] {
  return [...records]
    .sort((left, right) => left.startedAt - right.startedAt)
    .map((record) => {
      const tokens = record.result?.usage?.totalTokens;
      const report = record.result?.report;
      return {
        delegationId: record.delegationId,
        agentName: record.agentName,
        modelId: record.modelId,
        status: record.status,
        startedAt: record.startedAt,
        ...(record.completedAt === undefined ? {} : { completedAt: record.completedAt }),
        turns: record.turns,
        toolCalls: record.toolCalls,
        ...(typeof tokens === "number" && Number.isFinite(tokens) ? { tokens } : {}),
        ...(record.result?.contextCompactions === undefined
          ? {}
          : { compactions: record.result.contextCompactions }),
        ...(record.result?.contextDegraded ? { degraded: true } : {}),
        ...(typeof report === "string" ? { reportChars: report.length } : {}),
      };
    });
}

/** The part of a snapshot a later compare needs; cheap to keep in memory. */
export function fingerprintSegments(
  segments: readonly ContextSegmentSummary[],
): ContextSegmentFingerprint[] {
  return segments.map((segment) => ({
    label: segment.label,
    bucket: segment.bucket,
    ...(segment.group ? { group: segment.group } : {}),
    tokens: segment.tokens,
    startShare: segment.startShare,
  }));
}

/**
 * Report what moved between two snapshots of the same session.
 *
 * Order matters more than size: a change near the head invalidates the
 * provider's prompt cache for everything behind it, so the earliest changed
 * offset is the number worth acting on.
 */
export function diffContextSegments(
  previous: readonly ContextSegmentFingerprint[],
  current: readonly ContextSegmentSummary[],
): { changes: ContextSegmentChange[]; cacheBreakShare?: number } {
  const keyOf = (value: { label: string; bucket: string }): string =>
    `${value.bucket}\u0000${value.label}`;
  const previousByKey = new Map<string, ContextSegmentFingerprint[]>();
  for (const item of previous) {
    const key = keyOf(item);
    const list = previousByKey.get(key);
    if (list) list.push(item);
    else previousByKey.set(key, [item]);
  }

  const changes: ContextSegmentChange[] = [];
  const matched = new Set<ContextSegmentFingerprint>();

  for (const segment of current) {
    const candidates = previousByKey.get(keyOf(segment));
    const match = candidates?.find((item) => !matched.has(item));
    if (!match) {
      changes.push({
        kind: "added",
        label: segment.label,
        bucket: segment.bucket,
        ...(segment.group ? { group: segment.group } : {}),
        tokensAfter: segment.tokens,
        startShare: segment.startShare,
      });
      continue;
    }
    matched.add(match);
    const moved = Math.abs(segment.tokens - match.tokens);
    const threshold = Math.max(RESIZE_MIN_TOKENS, match.tokens * RESIZE_MIN_SHARE);
    if (moved > threshold) {
      changes.push({
        kind: "resized",
        label: segment.label,
        bucket: segment.bucket,
        ...(segment.group ? { group: segment.group } : {}),
        tokensBefore: match.tokens,
        tokensAfter: segment.tokens,
        startShare: segment.startShare,
      });
    }
  }

  for (const item of previous) {
    if (matched.has(item)) continue;
    changes.push({
      kind: "removed",
      label: item.label,
      bucket: item.bucket,
      ...(item.group ? { group: item.group } : {}),
      tokensBefore: item.tokens,
      startShare: item.startShare,
    });
  }

  changes.sort((left, right) => left.startShare - right.startShare);
  const earliest = changes[0];
  return {
    changes,
    ...(earliest === undefined ? {} : { cacheBreakShare: earliest.startShare }),
  };
}

/** Assemble the ordered view. Pure apart from the injected clock. */
export function buildContextView(input: ContextViewInput): BuiltContextView {
  const drafts: DraftSegment[] = [];
  const conversation: DraftSegment[] = [];
  // Head: prompt sections. Then tool declarations. Then transcript rows —
  // the same order the provider receives them in the request body.
  input.messages.forEach((message, index) => {
    if (message.role === "system") {
      drafts.push(...draftSections(message));
      return;
    }
    conversation.push(...messageDrafts(message, index, input.injectedMemory));
  });
  const tools = [...input.tools].sort((left, right) => left.name.localeCompare(right.name));
  for (const tool of tools) {
    const source = toolSource(tool, input.resolveToolSource);
    drafts.push({
      kind: "tool",
      label: tool.name,
      group: source,
      bucket: "tools",
      text: toolDeclarationText(tool),
    });
  }
  drafts.push(...conversation);

  const bodies = new Map<string, string>();
  const segments: ContextSegmentSummary[] = [];
  const totalChars = drafts.reduce((sum, draft) => sum + draft.text.length, 0);
  let cursor = 0;
  let heldChars = 0;
  let truncated = false;

  // Repeated labels (a second context section, another tool with the same
  // name) get a suffix so the list never shows two identical rows.
  const labelCounts = new Map<string, number>();

  drafts.forEach((draft, index) => {
    const seen = (labelCounts.get(draft.label) ?? 0) + 1;
    labelCounts.set(draft.label, seen);
    if (seen > 1) draft.label = `${draft.label} #${seen}`;
    const id = `segment-${index}`;
    let stored = draft.text;
    if (heldChars + stored.length > CONTEXT_SNAPSHOT_MAX_CHARS) {
      const room = Math.max(0, CONTEXT_SNAPSHOT_MAX_CHARS - heldChars);
      stored = stored.slice(0, room);
      truncated = true;
    }
    heldChars += stored.length;
    bodies.set(id, stored);
    const startShare = totalChars > 0 ? cursor / totalChars : 0;
    cursor += draft.text.length;
    segments.push({
      id,
      bucket: draft.bucket,
      kind: draft.kind,
      label: draft.label,
      ...(draft.group ? { group: draft.group } : {}),
      tokens: estimateMixedTokens(draft.text),
      chars: draft.text.length,
      startShare,
      ...(draft.volatile ? { volatile: true } : {}),
      preview: slicePreview(draft.text),
    });
  });

  const estimate = estimateContextTokens([...input.messages], input.model);
  const modelName = input.model
    ? `${input.model.provider ?? ""}/${input.model.id ?? ""}`.replace(/^\//, "")
    : undefined;
  const now = input.now ?? (() => new Date());
  const diff = input.previous ? diffContextSegments(input.previous, segments) : undefined;
  const cache = cacheStatsOf(input.messages);
  const delta: ContextViewDelta | undefined = input.requestDelta
    ? {
        chars: input.requestDelta.chars,
        since: input.requestDelta.since ?? now().toISOString(),
      }
    : undefined;
  const snapshot: ContextViewSnapshot = {
    sessionId: input.sessionId,
    snapshotId: input.snapshotId,
    capturedAt: now().toISOString(),
    ...(modelName ? { model: modelName } : {}),
    ...(input.model?.contextWindow ? { contextWindow: input.model.contextWindow } : {}),
    usedTokens: estimate.tokens,
    chars: totalChars,
    segments,
    ...(cache ? { cache } : {}),
    ...(diff && diff.changes.length > 0 ? { changes: diff.changes } : {}),
    ...(diff?.cacheBreakShare === undefined ? {} : { cacheBreakShare: diff.cacheBreakShare }),
    ...(input.previousCapturedAt ? { comparedAt: input.previousCapturedAt } : {}),
    ...(delta ? { delta } : {}),
  };

  return {
    snapshot,
    truncated,
    readBody(segmentId: string, offset: number, limit = CONTEXT_SEGMENT_PAGE_CHARS) {
      const body = bodies.get(segmentId);
      if (body === undefined) return undefined;
      const start = Math.max(0, Math.min(offset, body.length));
      const size = Math.max(1, Math.min(limit, CONTEXT_SEGMENT_PAGE_CHARS));
      const end = Math.min(body.length, start + size);
      return {
        segmentId,
        text: body.slice(start, end),
        totalChars: body.length,
        ...(end < body.length ? { nextOffset: end } : {}),
      };
    },
    release() {
      bodies.clear();
    },
  };
}
