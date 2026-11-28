# ADR 0035: Composer Git state badge

- Status: Accepted
- Date: 2026-11-25

## Context

ADR 0017 removed the composer workspace context rail. Two of its values were
passive, and one of them lied: when branch detection returned nothing the
renderer fell back to showing `main`, so a project that was not a repository
at all appeared to be on a branch. That misleading fallback is why the rail
went away, and the decision to remove it still stands.

What the rail got right was the intent: a person should be able to see, at a
glance and without typing a command, whether the folder they are working in is
a version-controlled project and which branch it is on. That need did not go
away with the rail.

## Decision

The composer toolbar carries a single Git badge. It reports the repository
state of the session's workspace and nothing else.

The badge never fabricates a branch. Every state is named:

| State | Shown as | Source |
|---|---|---|
| Repository on a branch | the branch name, plus the uncommitted count when dirty | `git rev-parse --is-inside-work-tree`, `git symbolic-ref --quiet HEAD`, `git status --porcelain` |
| Not a repository | "非 Git 项目" | `git rev-parse --is-inside-work-tree` is not `true` |
| Repository with no commits | "已初始化 · 待首次提交" | `git rev-parse --verify --quiet HEAD^{commit}` fails |
| Detached HEAD | "分离状态" | `git symbolic-ref --quiet HEAD` has no symbolic ref |
| Remote-hosted project | "远程项目" | the host's remote-workspace registry |

Detection runs in host-core only. The renderer never runs git, never receives
a repository path, and asks one question: "what is the git state of this
project".

Any git failure degrades to "not a repository" instead of surfacing as an
error. The badge is decoration; it must never break the composer.

The same facts reach the model as prompt context, so the model knows which
repository and branch it is working in without spending a tool call to find
out and without guessing. The prompt section states facts and points at the git
tools; it issues no orders of its own.

## Consequences

- The composer keeps one prompt surface and adds no height, seam, or
  separator for project or branch chrome.
- Branch metadata remains visible in Projects and in the isolated-session
  badge, which ADR 0017 kept.
- The state refreshes when the project changes and on a short interval while
  a project stays open, because external tools change git state and their
  event source is not in this process.
- The model no longer needs a `git status` call per turn to learn where it is.

## Alternatives

- Restore the old rail: rejected. It duplicated navigation and repeated the
  misleading `main` fallback this ADR exists to prevent.
- Show only a branch name when a branch exists, and nothing otherwise:
  rejected. Silence reads as "nothing to report" and leaves a person unable
  to tell a repository from a plain folder.
- Put the badge in the window chrome instead of the composer: rejected. The
  composer is where a person is when they are about to work on the project.
- Run git in the renderer: rejected. host-core owns every git command so the
  hardening in `session_worktrees/git.rs` cannot be bypassed.
