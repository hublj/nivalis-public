/**
 * Best-effort git checkpoint at the end of an agent turn.
 *
 * A checkpoint is a convenience, not part of the turn's result: a failure here
 * must never delay or fail a turn whose work already completed. The public
 * function therefore swallows every error, and callers use `void` to keep it
 * off the turn's critical path. The promise handle is retained internally so
 * that a fire-and-forget caller cannot leave an unobserved rejection behind.
 */

export interface AutoCheckpointOptions {
  /** Host RPC call (routed through `host.call("tools.execute", ...)`). */
  callTool: (toolName: string, args: Record<string, unknown>) => Promise<unknown>;
  /** Current workspace path. */
  workspacePath: string | null;
  /** Turn ordinal, used for the checkpoint label. */
  turnIndex: number;
  /** Whether automatic checkpoints are enabled. */
  enabled: boolean;
}

export interface AutoCheckpointResult {
  created: boolean;
  checkpoint?: string;
  ref?: string;
  reason?: string;
}

let internalTurnIndex = 0;
const inFlight = new Set<Promise<AutoCheckpointResult>>();

/** Clear the fallback counter and pending handles at the start of a new turn. */
export function resetAutoCheckpointState(): void {
  internalTurnIndex = 0;
  inFlight.clear();
}

/** Retain the handle until settlement so `void` callers stay rejection-safe. */
function track(promise: Promise<AutoCheckpointResult>): void {
  inFlight.add(promise);
  promise.then(
    () => { inFlight.delete(promise); },
    () => { inFlight.delete(promise); },
  );
}

export async function autoCheckpoint(
  options: AutoCheckpointOptions,
): Promise<AutoCheckpointResult> {
  const promise = runAutoCheckpoint(options);
  track(promise);
  return promise;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

/**
 * The host RPC may hand back the tool payload directly or wrap it in the
 * `tools.execute` envelope (`{ ok, content }`, where content can be JSON text).
 */
function payloadOf(response: unknown): Record<string, unknown> {
  const outer = asRecord(response);
  if (!outer) return {};
  if (!("content" in outer)) return outer;
  let content: unknown = outer.content;
  if (typeof content === "string") {
    try {
      content = JSON.parse(content);
    } catch {
      return {};
    }
  }
  return asRecord(content) ?? {};
}

async function runAutoCheckpoint(
  options: AutoCheckpointOptions,
): Promise<AutoCheckpointResult> {
  try {
    if (!options.enabled) return { created: false, reason: "未启用" };
    if (!options.workspacePath) return { created: false, reason: "无工作区" };

    const turnIndex = Number.isFinite(options.turnIndex)
      ? Math.trunc(options.turnIndex)
      : internalTurnIndex;
    internalTurnIndex = turnIndex + 1;

    const response = await options.callTool("GitCheckpoint", {
      path: options.workspacePath,
      label: `turn-${turnIndex}`,
    });

    const outer = asRecord(response);
    if (outer?.ok === false) {
      const detail = typeof outer.content === "string" ? outer.content : undefined;
      return { created: false, reason: detail || "工具调用失败" };
    }

    const payload = payloadOf(response);
    const checkpoint =
      typeof payload.checkpoint === "string" && payload.checkpoint
        ? payload.checkpoint
        : undefined;
    if (!checkpoint) return { created: false, reason: "工具未返回 checkpoint" };
    const ref =
      typeof payload.ref === "string" && payload.ref ? payload.ref : undefined;
    return { created: true, checkpoint, ...(ref ? { ref } : {}) };
  } catch (error) {
    return {
      created: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
