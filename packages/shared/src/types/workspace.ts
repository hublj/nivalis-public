import type { ProjectMemory } from "./filesystem.js";

/** Shared public types grouped by the owning application domain. */
export type AppNotificationKind = "task.completed" | "task.failed";

export type AppNotification = {
  id: string;
  kind: AppNotificationKind;
  sessionId: string;
  sessionTitle: string;
  turnId: string;
  errorCode?: string;
  createdAt: string;
  readAt?: string | null;
};

export type NotificationListResult = {
  notifications: AppNotification[];
  unreadCount: number;
};

export type RemoteWorkspace = { hostKey: string; path: string };

export type ProjectWorkspace = {
  remote?: RemoteWorkspace;
  path: string;
  name: string;
  /** Best-effort git branch from .git/HEAD when available. */
  branch?: string;
};

export type ProjectRecord = {
  id: number;
  path: string;
  name: string;
  pinned: boolean;
  createdAt: number;
  lastOpenedAt: number;
};

export type ProjectGroupRoot = {
  path: string;
  name: string;
  position: number;
};

export type ProjectGroupRecord = {
  remote?: RemoteWorkspace;
  id: string;
  name: string;
  primaryPath: string;
  roots: ProjectGroupRoot[];
  createdAt: number;
  updatedAt: number;
  pinned: boolean;
  lastOpenedAt: number;
  /** True for a compatibility projection of an old single-folder project. */
  legacy?: boolean;
  /** Previously removed roots remain suppressed from legacy projections. */
  detachedPaths?: string[];
};

export type ProjectGroupContext = {
  remote?: RemoteWorkspace;
  groupId: string;
  roots: ProjectGroupRoot[];
  instructions: string;
  memory: ProjectMemory;
};

/**
 * `authKind` for a provider row whose credential is a vendor-account OAuth
 * login rather than a pasted API key. Shared so main, the sidecar runtime and
 * the renderer all branch on the same spelling.
 */

/** `git.badge`: read-only repository state shown under the composer input. */
export const GitBadgeKinds = {
  BRANCH: "branch",
  NOT_GIT: "notGit",
  NO_COMMITS: "noCommits",
  DETACHED_HEAD: "detachedHead",
  REMOTE: "remote",
} as const;

export type GitBadgeKind = (typeof GitBadgeKinds)[keyof typeof GitBadgeKinds];

/** Mirrors the Rust `GitBadgeState` (serde `rename_all = "camelCase"`). */
export type GitBadgeState = {
  kind: GitBadgeKind;
  branch: string | null;
  repoName: string | null;
  dirtyCount: number | null;
  toplevel: string | null;
  detached: boolean;
};

/** One saved version shown in the composer's history panel (`git.history`). */
export type GitHistoryEntry = {
  hash: string;
  shortHash: string;
  author: string;
  /** Unix seconds, as reported by the host's `git log`. */
  timestamp: number;
  subject: string;
};

export type GitHistoryState = {
  entries: GitHistoryEntry[];
};

/** Result of `git.rollback`; the message is written by the host in Chinese. */
export type GitRollbackResult = {
  rolledBackTo?: string;
  savedWorktree?: string | null;
  message?: string;
};

/** Read-only plan of a remote backup (`GitPushPreview`); no network access. */
export interface GitPushPlan {
  remote: string;
  branch: string;
  upstreamBranch: string;
  scheme: string;
  host: string;
  url: string;
  head: string;
  ahead: number;
  behind: number;
}

/** Outcome of a confirmed remote backup (`GitPush`). */
export interface GitPushResult {
  pushed: boolean;
  remote: string;
  branch: string;
  upstreamBranch: string;
  host: string;
  head: string;
  pushedCommits: number;
  isNewBranch: boolean;
  message: string;
}
