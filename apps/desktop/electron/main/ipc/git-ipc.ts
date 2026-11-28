/**
 * Git state badge for the composer toolbar (ADR 0017 follow-up).
 *
 * A thin pass-through to host-core's `git.badge` method: host-core owns every
 * git command. The renderer asks "what is the git state of this project" and
 * gets a plain state record; it never receives a repository path and never
 * runs git itself.
 *
 * ADR 0017 removed the old composer rail because the renderer fell back to
 * showing `main` when detection failed. This channel always answers with an
 * explicit state instead, so an undetected repository renders as "not a git
 * project" rather than as a fabricated branch.
 */
import { ErrorCodes, IPC } from "@xueer/shared";
import type { HostProcess } from "../host-process";
import type { IpcRegistrar } from "./types";

export type GitIpcDependencies = {
  registrar: IpcRegistrar;
  getHost: () => HostProcess | null;
};

function requiredText(input: unknown, field: string): string {
  const value =
    input && typeof input === "object" ? (input as Record<string, unknown>)[field] : undefined;
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) {
    throw Object.assign(new Error(`${field} required`), {
      errorCode: ErrorCodes.INVALID_ARGUMENT,
    });
  }
  return text;
}

export function registerGitIpc({ registrar, getHost }: GitIpcDependencies): void {
  const host = (): HostProcess => {
    const current = getHost();
    if (!current) throw new Error("host unavailable");
    return current;
  };

  registrar.handle(IPC.invoke.gitBadge, async (input: unknown) =>
    host().call("git.badge", { projectPath: requiredText(input, "projectPath") }),
  );

  registrar.handle(IPC.invoke.gitHistory, async (input: unknown) => {
    const payload =
      input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    const limit = typeof payload.limit === "number" ? payload.limit : 20;
    return host().call("git.history", {
      projectPath: requiredText(input, "projectPath"),
      limit,
    });
  });

  // Rollback goes through the host's native Git tool. The UI owns the
  // confirmation dialog; the tool saves the current worktree before it
  // restores the chosen version, so no unsaved work is thrown away.
  registrar.handle(IPC.invoke.gitRollback, async (input: unknown) => {
    const payload =
      input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    const sessionId = typeof payload.sessionId === "string" ? payload.sessionId.trim() : "";
    if (!sessionId) {
      throw Object.assign(new Error("没有打开中的会话，无法回退版本"), {
        errorCode: ErrorCodes.INVALID_ARGUMENT,
      });
    }
    return host().call("tools.execute", {
      sessionId,
      toolCallId: `git-rollback-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      mode: "agent",
      // The panel's own confirmation dialog is the user's gate here; there is
      // no agent turn to answer a host permission prompt for this call.
      permission_scope: "auto",
      toolName: "GitRollback",
      args: {
        path: requiredText(input, "projectPath"),
        checkpoint: requiredText(input, "hash"),
      },
    });
  });

  // Read-only backup plan. The renderer must show it before asking for the
  // backup itself, so this call never touches the network. Same host tool RPC
  // as the rollback above; the session id is only the tool's execution context.
  registrar.handle(IPC.invoke.gitPushPreview, async (input: unknown) => {
    const payload =
      input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    const sessionId = typeof payload.sessionId === "string" ? payload.sessionId.trim() : "";
    if (!sessionId) {
      throw Object.assign(new Error("没有打开中的会话，无法查看备份内容"), {
        errorCode: ErrorCodes.INVALID_ARGUMENT,
      });
    }
    return host().call("tools.execute", {
      sessionId,
      toolCallId: `git-backup-preview-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      mode: "agent",
      permission_scope: "auto",
      toolName: "GitPushPreview",
      args: {
        path: requiredText(input, "projectPath"),
      },
    });
  });

  // The renderer's confirmation dialog is the user's gate for this call too:
  // by the time we get here the destination and version count were shown and
  // accepted, so there is no agent turn left to answer a permission prompt.
  registrar.handle(IPC.invoke.gitPush, async (input: unknown) => {
    const payload =
      input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    const sessionId = typeof payload.sessionId === "string" ? payload.sessionId.trim() : "";
    if (!sessionId) {
      throw Object.assign(new Error("没有打开中的会话，无法备份到远程"), {
        errorCode: ErrorCodes.INVALID_ARGUMENT,
      });
    }
    return host().call("tools.execute", {
      sessionId,
      toolCallId: `git-backup-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      mode: "agent",
      permission_scope: "auto",
      toolName: "GitPush",
      args: {
        path: requiredText(input, "projectPath"),
      },
    });
  });
}
