/**
 * Durable memory IPC.
 *
 * The renderer never talks to SQLite: every call is forwarded to the host,
 * which owns the store and canonicalizes project paths. The renderer only
 * chooses the scope and the payload.
 */
import { IPC } from "@xueer/shared";
import type { HostProcess } from "../host-process";
import type { IpcRegistrar } from "./types";

type MemoryScopeInput = {
  projectPath?: unknown;
  sessionId?: unknown;
  includeDisabled?: unknown;
};

function projectPathOf(input: MemoryScopeInput): string | undefined {
  return typeof input.projectPath === "string" && input.projectPath.trim()
    ? input.projectPath.trim()
    : undefined;
}

function sessionIdOf(input: MemoryScopeInput): string | undefined {
  return typeof input.sessionId === "string" && input.sessionId.trim()
    ? input.sessionId.trim()
    : undefined;
}

export function registerMemoryIpc({
  registrar,
  getHost,
}: {
  registrar: IpcRegistrar;
  getHost: () => HostProcess | null;
}): void {
  registrar.handle(IPC.invoke.memoryList, async (input: MemoryScopeInput = {}) => {
    const host = getHost();
    if (!host) throw new Error("host unavailable");
    return host.call("memory.list", {
      projectPath: projectPathOf(input),
      sessionId: sessionIdOf(input),
      includeDisabled: input.includeDisabled === true,
    });
  });

  registrar.handle(
    IPC.invoke.memorySave,
    async (
      input: MemoryScopeInput & {
        id?: unknown;
        title?: unknown;
        content?: unknown;
        scope?: unknown;
        enabled?: unknown;
        source?: unknown;
      } = {},
    ) => {
      const host = getHost();
      if (!host) throw new Error("host unavailable");
      return host.call("memory.save", {
        id: typeof input.id === "string" && input.id.trim() ? input.id.trim() : undefined,
        title: typeof input.title === "string" ? input.title : "",
        content: typeof input.content === "string" ? input.content : "",
        scope: typeof input.scope === "string" ? input.scope : "global",
        projectPath: projectPathOf(input),
        sessionId: sessionIdOf(input),
        enabled: typeof input.enabled === "boolean" ? input.enabled : undefined,
        source: typeof input.source === "string" ? input.source : "user",
      });
    },
  );

  registrar.handle(IPC.invoke.memoryDelete, async (input: { id?: unknown } = {}) => {
    const host = getHost();
    if (!host) throw new Error("host unavailable");
    return host.call("memory.delete", {
      id: typeof input.id === "string" ? input.id : "",
    });
  });

  registrar.handle(
    IPC.invoke.memorySetEnabled,
    async (input: { id?: unknown; enabled?: unknown } = {}) => {
      const host = getHost();
      if (!host) throw new Error("host unavailable");
      return host.call("memory.setEnabled", {
        id: typeof input.id === "string" ? input.id : "",
        enabled: input.enabled === true,
      });
    },
  );

  registrar.handle(
    IPC.invoke.memorySearch,
    async (
      input: MemoryScopeInput & { query?: unknown; limit?: unknown } = {},
    ) => {
      const host = getHost();
      if (!host) throw new Error("host unavailable");
      return host.call("memory.search", {
        query: typeof input.query === "string" ? input.query : "",
        projectPath: projectPathOf(input),
        sessionId: sessionIdOf(input),
        limit: typeof input.limit === "number" ? input.limit : undefined,
      });
    },
  );
}
