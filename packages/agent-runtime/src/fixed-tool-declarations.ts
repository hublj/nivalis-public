import { createHash } from "node:crypto";
import type { AgentMessage, AgentTool } from "@earendil-works/pi-agent-core";
import { getCurrentSystemMessage, toToolDeclaration, type Api, type Model } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import * as Value from "typebox/value";
import { contextBudgetLimitsFor, automaticCompactionThresholdFor } from "./context-budget.js";
import { estimateOutputCapInputTokens } from "./output-cap.js";

/**
 * Model-visible declarations for the native Git tools. host-core owns the
 * schemas and the execution; these entries exist so the provider sees the
 * same names and boundaries at declaration time. The `risk` field mirrors the
 * host's builtin_tool_defs and is carried only for parity with other fixed
 * declarations.
 */
export type FixedToolDeclaration = {
  name: string;
  label: string;
  description: string;
  risk: "low" | "medium" | "high";
  parameters: Parameters<typeof Type.Object>[0];
};

const optionalPath = {
  path: Type.Optional(Type.String({
    description: "Optional repository directory; defaults to the workspace root.",
  })),
};

export const GIT_TOOL_DECLARATIONS: readonly FixedToolDeclaration[] = [
  {
    name: "GitStatus",
    label: "GitStatus",
    risk: "low",
    description: "Inspect a git repository without changing anything. Returns isRepository, branch, head, hasCommits, staged/unstaged/untracked counts, and a `files` list with one-letter statuses. Outside a repository it returns {isRepository: false} instead of an error. Use this to answer 'what changed'; use Write/Edit to change file contents and GitAdd to stage them — never shell out to `git status`.",
    parameters: { ...optionalPath },
  },
  {
    name: "GitInit",
    label: "GitInit",
    risk: "medium",
    description: "Create a new git repository in the workspace or an explicit `path`. Idempotent: an existing repository returns {initialized: false, alreadyRepository: true} and nothing is rewritten. Do not use this to reset, move, or repair an existing repository.",
    parameters: { ...optionalPath },
  },
  {
    name: "GitAdd",
    label: "GitAdd",
    risk: "medium",
    description: "Stage an explicit list of files with `git add --`. `files` must be non-empty — a whole-repository add is deliberately unavailable so a stray commit cannot sweep up every file. Change file contents with Write/Edit first, then stage the exact files here. Returns the staged `added` list. Do not use Bash `git add` as a substitute.",
    parameters: {
      ...optionalPath,
      files: Type.Array(Type.String({ description: "Non-empty list of paths to stage, relative to the repository." })),
    },
  },
  {
    name: "GitCommit",
    label: "GitCommit",
    risk: "high",
    description: "Create a commit from the frozen index using git plumbing (write-tree, commit-tree, CAS update-ref) rather than `git commit`: hooks and signing are bypassed. `message` is required and capped at 8000 bytes; an optional `files` list is staged first. Sensitive file names and credential-like added lines are screened and block the commit. Use this only when the user asks to commit; do not use it to save intermediate work (GitCheckpoint) or to undo changes (GitRollback), and never build a commit with Bash. Returns hash, subject and files.",
    parameters: {
      ...optionalPath,
      message: Type.String({ description: "Commit message; first non-empty line becomes the subject." }),
      files: Type.Optional(Type.Array(Type.String())),
    },
  },
  {
    name: "GitLog",
    label: "GitLog",
    risk: "low",
    description: "Read recent commit history: hash, author, unix timestamp and subject per entry. `limit` defaults to 20 and is capped at 200. Read-only — no file or ref changes. Do not use Bash `git log`.",
    parameters: {
      ...optionalPath,
      limit: Type.Optional(Type.Number({ minimum: 1, description: "Maximum entries (default 20, max 200)." })),
    },
  },
  {
    name: "GitDiff",
    label: "GitDiff",
    risk: "low",
    description: "Read the unstaged working-tree diff by default, or the staged diff with `staged: true`; pass `file` to limit it to one path. Output is truncated at `maxBytes` (default 64KB, max 4MB) and credentials are redacted before they reach the model. Inspection only — use Read/Edit to change files. Returns `diff` and `truncated`.",
    parameters: {
      ...optionalPath,
      staged: Type.Optional(Type.Boolean({ description: "true for the index diff, false for the working tree." })),
      file: Type.Optional(Type.String({ description: "Optional single file to diff." })),
      maxBytes: Type.Optional(Type.Number({ minimum: 0, description: "Byte budget (default 65536, max 4194304)." })),
    },
  },
  {
    name: "GitCheckpoint",
    label: "GitCheckpoint",
    risk: "medium",
    description: "Save a recoverable snapshot of the current worktree without modifying it. A stash commit is pinned under refs/xueer/checkpoints/<timestamp>-<label> so git gc cannot drop it. Use this before a risky operation or when the user wants a named save point; it does not create a commit. Returns checkpoint hash, ref, label and hasChanges. Do not use Bash `git stash` instead.",
    parameters: {
      ...optionalPath,
      label: Type.Optional(Type.String({ description: "Optional short label; non-alphanumeric characters become '-'." })),
    },
  },
  {
    name: "GitRollback",
    label: "GitRollback",
    risk: "high",
    description: "Reset the index and working tree to a checkpoint hash or checkpoint ref. DESTRUCTIVE: `git reset --hard` discards staged and unstaged changes. Before resetting, the current worktree is frozen as a stash commit and returned as `savedWorktree`, recoverable with `git stash apply <hash>`; untracked files are unaffected. Provide exactly one of `checkpoint` or `ref`. Only use this when the user asks to roll back; never use it to switch branches or to edit files. Returns rolledBackTo, savedWorktree and message.",
    parameters: {
      ...optionalPath,
      checkpoint: Type.Optional(Type.String({ description: "Checkpoint commit hash." })),
      ref: Type.Optional(Type.String({ description: "Checkpoint ref name, e.g. refs/xueer/checkpoints/..." })),
    },
  },
  {
    name: "GitPushPreview",
    label: "GitPushPreview",
    risk: "low",
    description: "Show what a push to the remote would send, without touching the network. Reports the remote, the branch, the upstream branch, the destination host with any password removed, the commit that would be sent, and how many commits are ahead of and behind the remote. Call this BEFORE GitPush so the user can confirm the destination and the commit count. Read-only: it changes nothing and contacts nothing. Returns remote, branch, upstreamBranch, scheme, host, url, head, ahead and behind.",
    parameters: {
      ...optionalPath,
    },
  },
  {
    name: "GitPush",
    label: "GitPush",
    risk: "high",
    description: "Push the current branch to its configured remote branch. Always call GitPushPreview first and show the user the destination and the commit count, then call this only after the user agrees. The push sends exactly one ref and is never forced, so a remote that is ahead is rejected rather than overwritten. The transport is restricted to https, ssh and git, and the push runs from a throwaway repository so the repository's own credential helper, ssh command and hooks are not in effect. If the repository changed between the preview and this call, the push is refused. Never use this to upload files that are not already committed, and never use it to reach a destination the user did not confirm. Returns pushed, remote, branch, upstreamBranch, host, head, pushedCommits and isNewBranch.",
    parameters: {
      ...optionalPath,
    },
  },
];

export const GIT_TOOL_NAMES: ReadonlySet<string> = new Set(
  GIT_TOOL_DECLARATIONS.map((declaration) => declaration.name),
);

export const TOOL_ACTIVATION_SECTION = "tool_activation";
const activationSchema = Type.Object({
  version: Type.Literal(1), snapshot: Type.String({ pattern: "^[a-f0-9]{64}$" }),
  active: Type.Array(Type.String({ minLength: 1 }), { uniqueItems: true }),
}, { additionalProperties: false });

export type ToolDeclarationPolicy = {
  key: string;
  tools?: AgentTool[];
  fallback?: "tool-count" | "context-budget";
};

/** The verified Flash route has chronological system updates, but no tool deltas. */
export function toolDeclarationPolicy(
  model: Model<Api>, tools: readonly AgentTool[], deferred: ReadonlySet<string>, prompt: string, accountId: string,
): ToolDeclarationPolicy {
  const ordered = [...tools].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const key = createHash("sha256").update(JSON.stringify({
    account: accountId, model: model.id, api: model.api, endpoint: model.baseUrl.replace(/\/+$/, ""),
    tools: ordered.map(toToolDeclaration), deferred: [...deferred].sort(),
  })).digest("hex");
  if (model.id !== "deepseek-flash" || model.api !== "openai-completions"
    || model.baseUrl.replace(/\/+$/, "") !== "https://api.deepseek.com"
    || !model.compat || !("supportsMidConvoSystemMessages" in model.compat)
    || model.compat.supportsMidConvoSystemMessages !== true) return { key };
  // DeepSeek Chat Completions permits at most 128 functions. Never truncate.
  if (ordered.length > 128) return { key, fallback: "tool-count" };
  const budget = contextBudgetLimitsFor(model);
  const tokens = estimateOutputCapInputTokens({ messages: [], systemPrompt: prompt, tools: ordered }, model);
  // Leave the normal retained-tail budget available to the conversation. A
  // fixed catalog must not make every fresh/compacted request overflow again.
  if (tokens >= automaticCompactionThresholdFor(budget) - budget.keepRecentTokens) {
    return { key, fallback: "context-budget" };
  }
  return { key, tools: ordered };
}

export function toolActivationSection(key: string, active: ReadonlySet<string>): string {
  return JSON.stringify({ version: 1, snapshot: key, active: [...active].sort() });
}

/** A declaration is not activation. Malformed/new-version state fails closed. */
export function restoredToolActivation(messages: readonly AgentMessage[], key: string): { active: string[]; replayFrom: number } | undefined {
  const section = getCurrentSystemMessage(messages)?.sections?.[TOOL_ACTIVATION_SECTION];
  const closed = { active: [], replayFrom: messages.length };
  if (section == null) return messages.some((message) => message.role === "system"
    && TOOL_ACTIVATION_SECTION in (message.sections ?? {})) ? closed : undefined;
  try {
    const parsed: unknown = JSON.parse(section);
    if (!Value.Check(activationSchema, parsed) || parsed.snapshot !== key) return closed;
    const lastState = messages.map((message) => message.role === "system"
      && TOOL_ACTIVATION_SECTION in (message.sections ?? {})).lastIndexOf(true);
    return { active: parsed.active, replayFrom: lastState + 1 };
  } catch { return closed; }
}

/** Activation is appended after the result, never inserted into old instructions. */
export function syncToolActivation(messages: AgentMessage[], section: string): AgentMessage[] {
  if (getCurrentSystemMessage(messages)?.sections?.[TOOL_ACTIVATION_SECTION] === section) return messages;
  const timestamp = messages.reduce((latest, message) => Math.max(latest, message.timestamp + 1), Date.now());
  return [...messages, { role: "system", content: "", timestamp, sections: { [TOOL_ACTIVATION_SECTION]: section } }];
}
