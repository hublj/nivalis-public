/**
 * Durable memory contract shared by the host, Electron main, and renderer.
 *
 * `global` entries follow the user across projects, `project` entries belong to
 * one canonical project path, and `session` entries live with one session.
 */
export type MemoryScope = "global" | "project" | "session";

/** Who authored the entry. Agent-written entries stay visually distinct. */
export type MemorySource = "user" | "agent";

export type MemoryEntry = {
  id: string;
  title: string;
  content: string;
  /** Optional synonyms/aliases that bridge lexical gaps in retrieval. */
  keywords?: string;
  scope: MemoryScope;
  projectPath?: string;
  sessionId?: string;
  /** Mounted entries are injected; unmounted entries stay dormant. */
  enabled: boolean;
  source: MemorySource;
  createdAt: number;
  updatedAt: number;
  useCount: number;
  lastUsedAt?: number;
};

export type MemorySaveInput = {
  id?: string;
  title?: string;
  content: string;
  keywords?: string;
  scope: MemoryScope;
  projectPath?: string;
  sessionId?: string;
  enabled?: boolean;
  source?: MemorySource;
};

export type MemoryListResult = {
  entries: MemoryEntry[];
};

export type MemorySaveResult = {
  entry: MemoryEntry;
};
