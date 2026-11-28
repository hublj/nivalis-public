//! Integration tests for the composer Git badge.
//!
//! The badge is the first thing a non-programmer sees about a project, so its
//! detection must be honest in every state: a plain folder, a fresh repository,
//! a repository with commits, and a detached HEAD each render their own state
//! and never borrow a branch name from another state.
//!
//! ADR 0017 removed the old composer rail because the renderer showed `main`
//! when detection returned nothing. These tests pin the opposite behaviour.

use super::badge::{badge_state, count_user_visible_changes, GitBadgeKind};
use crate::session_worktrees::git::GitRunner;
use std::path::Path;

fn git_available() -> bool {
    std::process::Command::new("git")
        .arg("--version")
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false)
}

fn run_git(dir: &Path, args: &[&str]) {
    let status = std::process::Command::new("git")
        .args(args)
        .current_dir(dir)
        .status()
        .expect("git runs");
    assert!(status.success(), "git {args:?} failed");
}

#[tokio::test]
async fn a_plain_folder_is_not_a_git_project() {
    if !git_available() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let state = badge_state(&GitRunner::default(), dir.path()).await;
    assert_eq!(state.kind, GitBadgeKind::NotGit);
    assert_eq!(state.branch, None);
    assert_eq!(state.dirty_count, None);
    assert_eq!(state.detached, false);
}

#[tokio::test]
async fn a_fresh_repository_has_no_commits_yet() {
    if !git_available() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    run_git(dir.path(), &["init", "--initial-branch=main"]);
    let state = badge_state(&GitRunner::default(), dir.path()).await;
    assert_eq!(state.kind, GitBadgeKind::NoCommits);
    // An unborn HEAD still names a branch; the badge says "待首次提交", not a
    // fabricated commit state.
    assert_eq!(state.branch.as_deref(), Some("main"));
    assert_eq!(state.detached, false);
}

#[tokio::test]
async fn a_repository_with_commits_reports_branch_and_dirty_count() {
    if !git_available() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    run_git(dir.path(), &["init", "--initial-branch=main"]);
    run_git(dir.path(), &["config", "user.email", "badge@example.invalid"]);
    run_git(dir.path(), &["config", "user.name", "Badge Test"]);
    std::fs::write(dir.path().join("README.md"), "# badge\n").unwrap();
    run_git(dir.path(), &["add", "README.md"]);
    run_git(dir.path(), &["commit", "-m", "init"]);
    assert_eq!(badge_state(&GitRunner::default(), dir.path()).await.kind, GitBadgeKind::Branch);

    std::fs::write(dir.path().join("dirty.txt"), "uncommitted\n").unwrap();
    let state = badge_state(&GitRunner::default(), dir.path()).await;
    assert_eq!(state.kind, GitBadgeKind::Branch);
    assert_eq!(state.branch.as_deref(), Some("main"));
    assert_eq!(state.dirty_count, Some(1));
    assert_eq!(state.detached, false);
}

#[tokio::test]
async fn a_detached_head_is_reported_as_detached() {
    if !git_available() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    run_git(dir.path(), &["init", "--initial-branch=main"]);
    run_git(dir.path(), &["config", "user.email", "badge@example.invalid"]);
    run_git(dir.path(), &["config", "user.name", "Badge Test"]);
    std::fs::write(dir.path().join("README.md"), "# badge\n").unwrap();
    run_git(dir.path(), &["add", "README.md"]);
    run_git(dir.path(), &["commit", "-m", "init"]);
    let head = std::process::Command::new("git")
        .args(["rev-parse", "HEAD"])
        .current_dir(dir.path())
        .output()
        .expect("git runs");
    let head = String::from_utf8_lossy(&head.stdout).trim().to_string();
    run_git(dir.path(), &["checkout", "--detach", &head]);

    let state = badge_state(&GitRunner::default(), dir.path()).await;
    assert_eq!(state.kind, GitBadgeKind::DetachedHead);
    assert_eq!(state.detached, true);
    assert_eq!(state.branch, None);
}

#[test]
fn store_entries_are_not_counted_as_user_changes() {
    // `git status --porcelain` normally hides `.git/`, but a synthetic
    // output pins the filter even if a future git version reports one.
    let porcelain = " M src/main.rs\n?? .git/config\n M .jj/repo/store\n?? notes.txt\n";
    assert_eq!(count_user_visible_changes(porcelain), 2);
}

#[tokio::test]
async fn a_missing_directory_degrades_to_not_git() {
    if !git_available() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let missing = dir.path().join("does-not-exist");
    let state = badge_state(&GitRunner::default(), &missing).await;
    assert_eq!(state.kind, GitBadgeKind::NotGit);
}
