# Human acceptance before merge

> Status: policy. Enforced by `AGENTS.md` §5 (fixed delivery order, steps
> 10–11) and mirrored in `CLAUDE.md`.

## Why this exists

Automated tests prove only what the agent thought to test. They cannot prove
that a real window renders, that a real provider key works, that a real
balance decrements, or that the product survives a power cut. Only the owner
can.

A merge is effectively irreversible: it lands in history, in the release
lane, and in what users receive. So the merge decision belongs to the owner,
not to the agent and not to a green test run.

## Two acceptance stages, not one

Acceptance is not a single event. There are two stages, with different
artifacts and different questions:

| Stage | When | Artifact | Question answered |
|---|---|---|---|
| 1. Development build | before merge | dev build from the task worktree | is the change right? |
| 2. Installed package | after merge and packaging | installer / portable exe | does the shipped product work? |

Stage 1 decides whether the change enters history. Stage 2 decides whether
the release is good. A defect found in Stage 2 is a new patch-level fix, not
a reason to rewrite history.

## Stage 1 — development build, seen by the owner

The development build is a test artifact, not a release. It exists so the
change can be judged before it enters the branch history.

1. Create the branch + worktree from current `origin/main`.
2. Write in small steps, committing each coherent step. Draft commits are
   allowed and encouraged; they are the power-cut safety net.
3. Agent self-test: static checks, unit tests, integration tests.
4. Start the development build from the task worktree, never from a stale
   packaged installer.
5. Click through the changed surface the way a user would, including the
   failure and empty states that matter, and capture screenshots. Show the
   screenshots to the owner, or keep the window in front of the owner while
   testing.
6. The owner looks at it and agrees. Only then can the merge be requested.

The development-build pass is agent self-test plus owner review of the
screenshots. It is cheap, fast, and reversible: nothing has been merged yet.

For changes with no user-visible surface (pure internal refactor, docs,
tests, build scripts), skip the build and the screenshots. Do not start a
Desktop instance merely because the diff touches UI-shaped files.

## Stage 2 — install the packaged build

Packaging happens after the merge, following the release runbook.

1. Merge, then package.
2. The owner installs the package and uses it for real: real provider key,
   real balance, real latency, real window.
3. If a defect appears:
   - fix it on a new branch, derived from `main`;
   - run Stage 1 again on the new development build;
   - bump the patch version before packaging again (see below).
4. If it is clean, archive the installer and update the changelog.

An installed-build defect does not reopen the merged change. The merged
change stays in history; the fix is a separate, patch-level commit set.

## Version bump rules

Every packaged build carries a version. Choose the position by what changed:

| Change | Position | Example |
|---|---|---|
| Defect found after install | patch | 1.6.1 → 1.6.2 |
| New feature | minor | 1.6.x → 1.7.0 |
| Breaking change | major | 1.x → 2.0.0 |

A post-install fix always bumps the patch position, even when the fix is
one line. Two different installers must never carry the same version.

The version is not one number in one file. It is declared across the JS
package manifests, `Cargo.toml` / `Cargo.lock`, `APP_VERSION`, the READMEs,
and the changelog test. Change all of them, rebuild `@xueer/shared`, then run
the release docs check. The authoritative list lives in the release runbook
(`docs/spec/06-delivery/06-release-runbook.md`) and the handover card.

## Owner acceptance is a gate, not a formality

Not consent:

- a green test suite
- a clean diff review
- silence
- an approving reaction or a "looks fine"
- the owner having asked for the feature earlier

Consent:

- an explicit instruction to merge, in the current conversation.

If the owner cannot look right now, the branch stays open. Never merge "to
unblock" or "because it is obviously correct".

## Recovery after an unplanned stop

Power loss, crash, or a forced restart mid-task:

1. Run `git status --short` and `git log --oneline -5` in the task worktree.
2. If the worktree still exists, the committed steps are recoverable; the
   uncommitted ones are gone. Re-derive them from the task description; do not
   guess silently.
3. If the worktree is gone, recreate it from the branch and confirm the last
   committed step matches the delivery report.
4. Never restart a task from a clean `main` without checking whether the
   previous branch still holds work worth keeping.

## Boundaries

- This document governs the two acceptance stages, the merge decision, and
  the post-merge patch rule.
- It does not relax §3 (preserve existing behavior), §4 (architecture),
  §11 (security), or §12 (testing minimum bar).
- It does not authorize merging unreviewed or failing work. A merge
  instruction does not waive failing gates.
