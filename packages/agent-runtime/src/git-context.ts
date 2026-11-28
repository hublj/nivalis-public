/**
 * Git state for the prompt.
 *
 * The badge tells the human what the repository looks like; this tells the
 * model. Without it the model has to run `git status` to learn where it is,
 * which costs a tool round-trip on every turn and still leaves it guessing
 * whether the working tree is clean.
 *
 * Design rules:
 * - Facts, not instructions. The model must not treat this as a directive.
 * - One line, not a manual. It rides along with every request, so it has to
 *   stay cheap.
 * - Never invent a state. If the repository is unknown, say so.
 */

export type GitPromptState = {
  /** Repository root, when the project is inside one. */
  toplevel?: string | null;
  /** Current branch, absent for a detached HEAD or an unknown repository. */
  branch?: string | null;
  /** Number of uncommitted changes, when known. */
  dirtyCount?: number | null;
  /** True when HEAD is detached. */
  detached?: boolean;
  /** True when the project is not a git repository at all. */
  notGit?: boolean;
};

/**
 * Render the repository facts for the system prompt.
 *
 * Returns `undefined` when there is nothing worth saying, so the caller can
 * skip the section entirely instead of adding an empty heading.
 */
export function gitContextPrompt(state?: GitPromptState | null): string | undefined {
  if (!state) return undefined;

  if (state.notGit) {
    return [
      "# Git",
      "",
      "This project is not a git repository. Do not run git commands here unless the user asks; if version control is needed, offer to initialize it.",
    ].join("\n");
  }

  const parts: string[] = [];
  if (state.branch) parts.push(`branch \`${state.branch}\``);
  if (state.detached) parts.push("HEAD is detached");
  const dirty = state.dirtyCount;
  if (typeof dirty === "number" && dirty > 0) {
    parts.push(`${dirty} uncommitted change${dirty === 1 ? "" : "s"} in the working tree`);
  }

  if (!parts.length) return undefined;

  const where = state.toplevel ? ` at \`${state.toplevel}\`` : "";
  return [
    "# Git",
    "",
    `The current project is a git repository${where}: ${parts.join(", ")}.`,
    "Use the git tools for any version-control action; do not guess the branch or the dirty state.",
  ].join("\n");
}
