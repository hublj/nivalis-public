# ADR 0350 — Native Git capabilities live in the host, not in the model

- Status: accepted
- Date: 2026-11-25
- Relates to: [ADR 0017](0017-remove-composer-workspace-context-rail.md), [ADR 0035](0035-composer-git-state-badge.md), ADR 0329 (worktree isolation)

## Context

The agent's ability to manage versions was never a capability of the product; it
was a property of whichever model happened to be driving. A model that knew
`git` well produced clean history. A model that did not produced nothing at
all — and the failure mode is silent, because an unversioned working tree
looks exactly like a quiet afternoon until the day it matters. On 2026-11-25
that day nearly arrived: kernel work was never committed, and the code was
recovered only because a stray bundle file happened to contain it.

The fix cannot be "write better instructions". Instructions are advisory, and
the next model may not follow them. The fix has to be structural: the product
owns version management, and the model consumes it through a fixed interface.

## Decision

Version management becomes a first-class host capability with three parts.

**1. One hardened execution layer.** Every git invocation in the product goes
through `crates/host-core/src/git/executor.rs`, which refuses any option that
makes git run a program the caller did not name, and neutralises every filter
and merge driver the repository defines. A repository the agent opens cannot
execute code through its own git configuration. The layer is a trait
(`GitExecutor`), so the whole part can be detached without touching the
program around it.

**2. Eight fixed tools instead of shell commands.** `GitStatus`, `GitInit`,
`GitAdd`, `GitCommit`, `GitLog`, `GitDiff`, `GitCheckpoint`, `GitRollback` are
declared in `builtin_tool_defs()` with the same shape as every other built-in
tool. The model calls a tool; it never composes a git command line. Tool
descriptions state what the tool does *and* when not to use it, because a tool
that only looks capable pushes the model back to the shell.

**3. The host commits, never the model.** `GitCommit` does not run
`git commit`. It freezes the index with `write-tree`, checks the fingerprint
`head:tree` twice, screens the staged content for credential-shaped values,
creates the commit object with `commit-tree --no-gpg-sign`, and moves `HEAD`
with `update-ref HEAD <new> <old>`. The compare-and-swap write is what makes
the commit safe: a tree that changed after the check cannot enter history. No
hook runs, no editor opens, no signing program is invoked.

`GitRollback` freezes the current worktree with `stash create` before
`reset --hard`, and returns that stash hash, so a rollback is itself
reversible.

## Consequences

- The agent can no longer lose work by not knowing git. A turn that changes
  files ends with a checkpoint the host wrote, whether or not the model
  remembered to ask for one.
- Every git operation is auditable in one place, and every one of them is
  screened. The blast radius of a hostile repository is bounded by the
  executor, not by the model's judgement.
- Rollback is a user-facing operation, not a git operation. The desktop UI
  says "回退到这里" and never names a ref, a hash, or a reset.
- `git push` is deliberately absent for now. It is the one operation whose
  failure is not local, and it deserves its own review rather than riding in
  with the rest.

## Rejected alternatives

- **Keep git in the shell, improve the prompt.** This is the status quo that
  failed. Prompts are advisory.
- **Let the model call git directly through a broader tool.** That restores the
  option-screening gap the executor closes, and it makes every future git
  operation a decision the model has to get right.
- **Ship the whole Reasonix git subsystem.** It is Go, this host is Rust, and
  most of it is a web application around the git calls rather than the calls
  themselves. Two modules were worth porting: the execution hardening and the
  commit semantics. The rest was not.
