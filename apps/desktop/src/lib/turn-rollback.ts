import type { ReviewChangeStatus, UiMessage } from "@xueer/shared";
import { reviewChangeFromMessage } from "./workspace-review.ts";

/**
 * What the bottom rollback entry should restore.
 *
 * `conversation` drops the last turn's messages, `files` restores only the
 * workspace files that turn changed, and `both` does the two together after
 * saving a durable restore point.
 */
export type TurnRollbackScope = "conversation" | "files" | "both";

/** One workspace file the last turn touched, merged across its edits. */
export type TurnRollbackFile = {
  path: string;
  status: ReviewChangeStatus;
  additions: number;
  deletions: number;
  /** The turn's snapshots for this file, in transcript order. */
  snapshotIds: string[];
  /** Messages that carry this file's review records. */
  messageIds: string[];
  /** At least one recorded change of this file is still applied. */
  active: boolean;
};

export type LastTurnRollbackPlan = {
  /** The user message that opens the last turn. */
  userMessageId: string;
  files: TurnRollbackFile[];
};

/**
 * Describe the last turn from the transcript already on screen.
 *
 * The tail of the transcript is always loaded, so the last user message and
 * everything the agent did after it are available without another host read.
 * Returns null when the session has no human turn to roll back.
 */
export function planLastTurnRollback(
  messages: readonly UiMessage[],
): LastTurnRollbackPlan | null {
  let userIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    // A relayed session message is not human input, so it opens no turn the
    // user may undo.
    if (message.role === "user" && !message.sessionMessage) {
      userIndex = index;
      break;
    }
  }
  if (userIndex < 0) return null;

  const byPath = new Map<string, TurnRollbackFile>();
  const created = new Set<string>();
  for (const message of messages.slice(userIndex + 1)) {
    const change = reviewChangeFromMessage(message);
    if (!change) continue;
    if (change.status === "added") created.add(change.path);
    const existing = byPath.get(change.path);
    if (!existing) {
      byPath.set(change.path, {
        path: change.path,
        status: change.status,
        additions: change.additions,
        deletions: change.deletions,
        snapshotIds: [change.snapshotId],
        messageIds: [message.id],
        active: change.state !== "rolledBack",
      });
      continue;
    }
    existing.additions += change.additions;
    existing.deletions += change.deletions;
    existing.active ||= change.state !== "rolledBack";
    existing.snapshotIds.push(change.snapshotId);
    if (!existing.messageIds.includes(message.id)) {
      existing.messageIds.push(message.id);
    }
    existing.status =
      change.status === "deleted"
        ? "deleted"
        : created.has(change.path)
          ? "added"
          : "modified";
  }

  return {
    userMessageId: messages[userIndex].id,
    files: [...byPath.values()],
  };
}

/**
 * The snapshot that owns the whole file chain this turn applied.
 *
 * `rollbackFile` resolves every change of the file inside that turn from any
 * one of its snapshots, so the latest anchor is the cheapest correct choice.
 */
export function rollbackAnchorId(file: TurnRollbackFile): string | null {
  return file.snapshotIds.at(-1) ?? null;
}

/** Files that still carry applied changes and can therefore be restored. */
export function activeRollbackFiles(
  plan: LastTurnRollbackPlan,
): TurnRollbackFile[] {
  return plan.files.filter((file) => file.active);
}

/**
 * Whether a conversation-only rollback must end with a workspace state note.
 *
 * The removed turn took its tool calls out of model context while its file
 * writes stay on disk. Without a note the next request looks like a clean
 * workspace, so the model may assume a file it never wrote. Restoring the
 * files instead needs no note: the workspace matches the remaining history.
 */
export function needsWorkspaceNote(
  scope: TurnRollbackScope,
  files: readonly TurnRollbackFile[],
): boolean {
  return scope === "conversation" && files.length > 0;
}
