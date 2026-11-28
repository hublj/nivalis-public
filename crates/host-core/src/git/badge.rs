//! Lightweight repository detection for the decorative composer badge.
//!
//! This deliberately does not call `session_worktrees::probe::probe`: that
//! probe also requires git >= 2.29 and a free `xueer` branch namespace, which
//! gate worktree creation but would misreport ordinary repositories.

use std::path::Path;

use serde::Serialize;

use crate::session_worktrees::git::GitRunner;

use super::vcsstore::is_user_visible_change;

/// State of the Git badge under the composer input. Only `kind` and
/// `detached` are always present, so a partially probed repository still
/// renders without an RPC error.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBadgeState {
    pub kind: GitBadgeKind,
    pub branch: Option<String>,
    pub repo_name: Option<String>,
    pub dirty_count: Option<u32>,
    pub toplevel: Option<String>,
    pub detached: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum GitBadgeKind {
    Branch,
    NotGit,
    NoCommits,
    DetachedHead,
    Remote,
}

/// The badge is decoration, never a gate: any git failure degrades to
/// `NotGit` instead of surfacing as an RPC error.
/// TODO: add an `Unknown` kind if the UI must distinguish "git failed" from
/// "not a repository".
pub async fn badge_state(git: &GitRunner, project_path: &Path) -> GitBadgeState {
    let inside = git
        .output(project_path, &["rev-parse", "--is-inside-work-tree"])
        .await;
    match inside {
        Ok(output) if output.success() && output.stdout.trim() == "true" => {}
        _ => return not_git(),
    }

    let toplevel = match git
        .run(project_path, &["rev-parse", "--show-toplevel"])
        .await
    {
        Ok(value) => value.trim().to_string(),
        Err(_) => return not_git(),
    };
    let repo_name = Path::new(&toplevel)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned());

    let has_commit = git
        .output(
            project_path,
            &["rev-parse", "--verify", "--quiet", "HEAD^{commit}"],
        )
        .await;
    let has_commit = match has_commit {
        Ok(output) => output.success(),
        Err(_) => return not_git(),
    };

    // An unborn HEAD still resolves to `refs/heads/<name>`, so read it for
    // `NoCommits` too. A detached HEAD has no symbolic ref at all.
    let head = git
        .output(project_path, &["symbolic-ref", "--quiet", "HEAD"])
        .await;
    let branch = match head {
        Ok(output) if output.success() => output
            .stdout
            .trim()
            .strip_prefix("refs/heads/")
            .map(|name| name.to_string()),
        Ok(_) => None,
        Err(_) => return not_git(),
    };

    let kind = if !has_commit {
        GitBadgeKind::NoCommits
    } else if branch.is_none() {
        GitBadgeKind::DetachedHead
    } else {
        GitBadgeKind::Branch
    };

    let dirty_count = match git.output(project_path, &["status", "--porcelain"]).await {
        Ok(output) if output.success() => Some(count_user_visible_changes(&output.stdout)),
        _ => None,
    };

    GitBadgeState {
        kind,
        branch,
        repo_name,
        dirty_count,
        toplevel: Some(toplevel),
        detached: kind == GitBadgeKind::DetachedHead,
    }
}

/// A store's own bookkeeping is not a working-tree edit, so porcelain
/// entries under one must not raise the badge's dirty count.
pub(crate) fn count_user_visible_changes(stdout: &str) -> u32 {
    stdout
        .lines()
        .filter(|line| !line.trim().is_empty())
        // Porcelain lines are `XY path`; only the path can name a store.
        .filter(|line| is_user_visible_change(line.get(3..).unwrap_or("")))
        .count() as u32
}

fn not_git() -> GitBadgeState {
    GitBadgeState {
        kind: GitBadgeKind::NotGit,
        branch: None,
        repo_name: None,
        dirty_count: None,
        toplevel: None,
        detached: false,
    }
}
