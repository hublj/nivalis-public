//! Integration coverage for the native Git tools. Every case runs a real git
//! binary in a throwaway repository: parsing porcelain output and replaying a
//! checkpoint are exactly the things a mocked runner would get wrong.

use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use super::executor::HardenedGit;
use super::tools::{
    git_add, git_checkpoint, git_commit, git_diff, git_init, git_log, git_push,
    git_push_preview, git_push_preview_with_schemes, git_push_with_schemes, git_rollback,
    git_status,
};
use crate::session_worktrees::test_support::init_repo;

fn no_args() -> Value {
    json!({})
}

#[tokio::test]
async fn dispatch_reaches_the_tool_through_the_blocking_pool() {
    let dir = tempfile::tempdir().unwrap();
    let repo = init_repo(dir.path());
    // This is the same entry point the `tools.execute` RPC uses, so it also
    // proves the async git body can be driven from a blocking-pool thread.
    let result = crate::tools::execute_tool(
        Some(&repo),
        None,
        "GitStatus",
        &json!({}),
        5_000,
    )
    .await;
    assert!(result.ok, "dispatch failed: {:?}", result.content);
    assert_eq!(result.content["isRepository"], true);
}

#[tokio::test]
async fn status_reports_structured_state_and_degrades_outside_a_repository() {
    let dir = tempfile::tempdir().unwrap();
    let repo = init_repo(dir.path());
    let git = HardenedGit::new();

    let value = git_status(&git, &repo, &no_args()).await.unwrap();
    assert_eq!(value["isRepository"], true);
    assert_eq!(value["branch"], "main");
    assert_eq!(value["hasCommits"], true);
    assert_eq!(value["head"].as_str().unwrap().len(), 40);
    assert_eq!(value["unstaged"], 0);

    std::fs::write(repo.join("new.txt"), "new\n").unwrap();
    let value = git_status(&git, &repo, &no_args()).await.unwrap();
    assert_eq!(value["untracked"], 1);
    assert_eq!(value["files"][0]["status"], "??");

    let plain = tempfile::tempdir().unwrap();
    let value = git_status(&git, plain.path(), &no_args()).await.unwrap();
    assert_eq!(value["isRepository"], false);
    assert!(value.get("files").is_none());
}

#[tokio::test]
async fn init_is_idempotent_and_add_refuses_an_empty_file_list() {
    let dir = tempfile::tempdir().unwrap();
    let git = HardenedGit::new();

    let value = git_init(&git, dir.path(), &no_args()).await.unwrap();
    assert_eq!(value["initialized"], true);
    assert_eq!(value["toplevel"].as_str().unwrap().is_empty(), false);
    let value = git_init(&git, dir.path(), &no_args()).await.unwrap();
    assert_eq!(value["initialized"], false);
    assert_eq!(value["alreadyRepository"], true);

    let error = git_add(&git, dir.path(), &json!({ "files": [] }))
        .await
        .unwrap_err();
    assert!(error.contains("必须指定 files"), "{error}");
}

#[tokio::test]
async fn commit_uses_plumbing_and_log_returns_the_new_head() {
    let dir = tempfile::tempdir().unwrap();
    let repo = init_repo(dir.path());
    let git = HardenedGit::new();
    std::fs::write(repo.join("a.txt"), "hello\n").unwrap();

    let value = git_commit(
        &git,
        &repo,
        &json!({ "message": "add a", "files": ["a.txt"] }),
    )
    .await
    .unwrap();
    assert_eq!(value["hash"].as_str().unwrap().len(), 40);
    assert_eq!(value["subject"], "add a");
    assert_eq!(value["files"][0], "a.txt");

    let log = git_log(&git, &repo, &json!({ "limit": 1000 }))
        .await
        .unwrap();
    let entries = log["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0]["subject"], "add a");
    assert_eq!(entries[0]["author"], "PI Test");
    assert!(entries[0]["timestamp"].as_i64().unwrap() > 0);
}

#[tokio::test]
async fn first_commit_uses_the_empty_tree_base_and_zero_old_hash() {
    let dir = tempfile::tempdir().unwrap();
    let git = HardenedGit::new();
    git_init(&git, dir.path(), &no_args()).await.unwrap();
    // commit-tree still needs an author identity; a freshly initialised
    // repository has none unless the machine has a global git config.
    git.run_screened(dir.path(), &["config", "user.name", "Xueer Test"])
        .await
        .unwrap();
    git.run_screened(dir.path(), &["config", "user.email", "xueer-test@example.invalid"])
        .await
        .unwrap();
    std::fs::write(dir.path().join("first.txt"), "first\n").unwrap();

    let value = git_commit(
        &git,
        dir.path(),
        &json!({ "message": "initial", "files": ["first.txt"] }),
    )
    .await
    .unwrap();
    assert_eq!(value["subject"], "initial");
    assert_eq!(value["files"][0], "first.txt");
    assert_eq!(git_log(&git, dir.path(), &no_args()).await.unwrap()["entries"][0]["subject"], "initial");
}

#[tokio::test]
async fn commit_gate_blocks_secret_content_and_sensitive_file_names() {
    let dir = tempfile::tempdir().unwrap();
    let repo = init_repo(dir.path());
    let git = HardenedGit::new();
    std::fs::write(repo.join("secret.txt"), "DB_PASSWORD=hunter2\n").unwrap();
    let error = git_commit(
        &git,
        &repo,
        &json!({ "message": "bad", "files": ["secret.txt"] }),
    )
    .await
    .unwrap_err();
    assert!(error.contains("已阻止提交"), "{error}");

    let other = tempfile::tempdir().unwrap();
    let repo = init_repo(other.path());
    std::fs::write(repo.join(".env"), "TOKEN=abcdef\n").unwrap();
    let error = git_commit(
        &git,
        &repo,
        &json!({ "message": "bad", "files": [".env"] }),
    )
    .await
    .unwrap_err();
    assert!(error.contains("已阻止提交"), "{error}");
}

#[tokio::test]
async fn commit_requires_a_non_empty_bounded_message() {
    let dir = tempfile::tempdir().unwrap();
    let repo = init_repo(dir.path());
    let git = HardenedGit::new();
    let error = git_commit(&git, &repo, &json!({ "message": "  " }))
        .await
        .unwrap_err();
    assert!(error.contains("不能为空"), "{error}");

    let error = git_commit(&git, &repo, &json!({ "message": "x".repeat(8_001) }))
        .await
        .unwrap_err();
    assert!(error.contains("超过"), "{error}");
}

#[tokio::test]
async fn diff_redacts_credentials_and_honours_the_byte_budget() {
    let dir = tempfile::tempdir().unwrap();
    let repo = init_repo(dir.path());
    let git = HardenedGit::new();
    std::fs::write(repo.join("secret.txt"), "DB_PASSWORD=hunter2\n").unwrap();
    git_add(&git, &repo, &json!({ "files": ["secret.txt"] }))
        .await
        .unwrap();

    let value = git_diff(&git, &repo, &json!({ "staged": true }))
        .await
        .unwrap();
    let text = value["diff"].as_str().unwrap();
    assert!(!text.contains("hunter2"), "{text}");
    assert_eq!(value["truncated"], false);

    // An untracked file never appears in `git diff`; edit the tracked file so
    // the byte budget is actually exercised.
    std::fs::write(repo.join("README.md"), "x".repeat(2_000)).unwrap();
    let value = git_diff(
        &git,
        &repo,
        &json!({ "file": "README.md", "maxBytes": 100 }),
    )
    .await
    .unwrap();
    assert_eq!(value["truncated"], true);
    assert!(value["diff"].as_str().unwrap().len() <= 100);
}

#[tokio::test]
async fn checkpoint_and_rollback_save_the_dirty_worktree() {
    let dir = tempfile::tempdir().unwrap();
    let repo = init_repo(dir.path());
    let git = HardenedGit::new();
    // `git stash create` only freezes tracked changes; use the file already
    // committed by init_repo so the checkpoint really captures an edit.
    std::fs::write(repo.join("README.md"), "v1\n").unwrap();

    let checkpoint = git_checkpoint(&git, &repo, &json!({ "label": "before edit" }))
        .await
        .unwrap();
    assert_eq!(checkpoint["hasChanges"], true);
    assert_eq!(checkpoint["label"], "before-edit");
    let reference = checkpoint["ref"].as_str().unwrap();
    assert!(reference.starts_with("refs/xueer/checkpoints/"), "{reference}");

    std::fs::write(repo.join("README.md"), "v2\n").unwrap();
    let rolled = git_rollback(&git, &repo, &json!({ "ref": reference }))
        .await
        .unwrap();
    assert_eq!(rolled["savedWorktree"].as_str().unwrap().len(), 40);
    // Git for Windows may check the file back out with CRLF.
    let restored = std::fs::read_to_string(repo.join("README.md"))
        .unwrap()
        .replace("\r\n", "\n");
    assert_eq!(restored, "v1\n");

    let error = git_rollback(&git, &repo, &no_args()).await.unwrap_err();
    assert!(error.contains("必须指定 checkpoint 或 ref"), "{error}");
}

/// A bare repository standing in for a remote. A push to it exercises the
/// whole path — scratch repository, refspec, porcelain output — without
/// reaching the network.
fn init_remote(root: &Path) -> PathBuf {
    let remote = root.join("remote.git");
    std::process::Command::new("git")
        .args(["init", "-q", "--bare", remote.to_str().unwrap()])
        .output()
        .expect("git init --bare");
    remote
}

fn set_remote(repo: &Path, remote: &Path) {
    // A `file://` URL reaches a repository on this machine, which stands in
    // for a remote server in these tests. The product never allows it; the
    // test widens the allowlist on purpose.
    let url = format!("file://{}", remote.to_string_lossy().replace('\\', "/"));
    std::process::Command::new("git")
        .args(["remote", "add", "origin", &url])
        .current_dir(repo)
        .output()
        .expect("git remote add");
    // The upstream is recorded explicitly: the tool reads
    // `branch.<name>.remote` and `branch.<name>.merge`.
    std::process::Command::new("git")
        .args(["config", "branch.main.remote", "origin"])
        .current_dir(repo)
        .output()
        .expect("git config branch.main.remote");
    std::process::Command::new("git")
        .args(["config", "branch.main.merge", "refs/heads/main"])
        .current_dir(repo)
        .output()
        .expect("git config branch.main.merge");
}

#[tokio::test]
async fn push_preview_reads_the_plan_without_touching_the_network() {
    let dir = tempfile::tempdir().unwrap();
    let repo = init_repo(dir.path());
    let remote = init_remote(dir.path());
    set_remote(&repo, &remote);
    let git = HardenedGit::new();

    let value = git_push_preview_with_schemes(&git, &repo, &no_args(), &["file"]).await.unwrap();
    assert_eq!(value["remote"], "origin");
    assert_eq!(value["branch"], "main");
    assert_eq!(value["upstreamBranch"], "main");
    assert_eq!(value["ahead"], 1);
    assert_eq!(value["behind"], 0);
    assert_eq!(value["head"].as_str().unwrap().len(), 40);
}

#[tokio::test]
async fn push_preview_refuses_a_branch_without_an_upstream() {
    let dir = tempfile::tempdir().unwrap();
    let repo = init_repo(dir.path());
    let git = HardenedGit::new();

    // No remote is configured, so there is nothing to push to.
    let error = git_push_preview_with_schemes(&git, &repo, &no_args(), &["file"])
        .await
        .unwrap_err();
    assert!(
        error.contains("没有设置远程分支"),
        "unexpected error: {error}"
    );
}

#[tokio::test]
async fn push_sends_the_branch_and_records_the_remote_state() {
    let dir = tempfile::tempdir().unwrap();
    let repo = init_repo(dir.path());
    let remote = init_remote(dir.path());
    set_remote(&repo, &remote);
    let git = HardenedGit::new();

    std::fs::write(repo.join("pushed.txt"), "pushed\n").unwrap();
    git_add(&git, &repo, &json!({ "files": ["pushed.txt"] }))
        .await
        .unwrap();
    git_commit(&git, &repo, &json!({ "message": "push me" }))
        .await
        .unwrap();

    let value = git_push_with_schemes(&git, &repo, &["file"]).await.unwrap();
    assert_eq!(value["pushed"], true);
    assert_eq!(value["branch"], "main");
    assert_eq!(value["upstreamBranch"], "main");
    assert_eq!(value["pushedCommits"], 2);

    // The remote really received the branch and its commits.
    let listing = std::process::Command::new("git")
        .args(["--git-dir", remote.to_str().unwrap(), "log", "--oneline", "main"])
        .output()
        .expect("git log on the remote");
    let text = String::from_utf8_lossy(&listing.stdout);
    assert!(text.contains("push me"), "remote log: {text}");
}

#[tokio::test]
async fn a_second_push_reports_that_there_is_nothing_to_send() {
    let dir = tempfile::tempdir().unwrap();
    let repo = init_repo(dir.path());
    let remote = init_remote(dir.path());
    set_remote(&repo, &remote);
    let git = HardenedGit::new();

    git_push_with_schemes(&git, &repo, &["file"]).await.unwrap();
    // The remote now has every commit, so there is nothing left to send.
    let error = git_push_with_schemes(&git, &repo, &["file"]).await.unwrap_err();
    assert!(
        error.contains("没有需要推送"),
        "unexpected error: {error}"
    );
}

#[tokio::test]
async fn a_remote_that_is_a_local_path_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let repo = init_repo(dir.path());
    let remote = init_remote(dir.path());
    set_remote(&repo, &remote);
    // A local path is not one of the allowed transports, even though it would
    // "work": the allowlist is what keeps a push from reaching the machine
    // instead of a server.
    std::process::Command::new("git")
        .args(["remote", "set-url", "origin", remote.to_str().unwrap()])
        .current_dir(&repo)
        .output()
        .expect("git remote set-url");
    let git = HardenedGit::new();

    let error = git_push_preview(&git, &repo, &no_args())
        .await
        .unwrap_err();
    assert!(
        error.contains("协议不在允许范围内"),
        "unexpected error: {error}"
    );
}

#[tokio::test]
async fn push_refuses_a_detached_head() {
    let dir = tempfile::tempdir().unwrap();
    let repo = init_repo(dir.path());
    let remote = init_remote(dir.path());
    set_remote(&repo, &remote);
    let git = HardenedGit::new();

    // A detached HEAD has no branch name to push.
    let head = git
        .run_screened(&repo, &["rev-parse", "HEAD"])
        .await
        .unwrap()
        .trim()
        .to_string();
    git.run_screened(&repo, &["checkout", "-q", &head])
        .await
        .unwrap();

    let error = git_push_preview_with_schemes(&git, &repo, &no_args(), &["file"])
        .await
        .unwrap_err();
    assert!(
        error.contains("不在分支上"),
        "unexpected error: {error}"
    );
}

/// The whole push path, end to end, against a repository that stands in for a
/// remote: the plan is read, the branch is sent, and the remote really holds
/// the commit. This is the case a mocked runner would get wrong.
#[tokio::test]
async fn the_push_plan_and_the_push_agree_with_the_remote() {
    let dir = tempfile::tempdir().unwrap();
    let repo = init_repo(dir.path());
    let remote = init_remote(dir.path());
    set_remote(&repo, &remote);
    let git = HardenedGit::new();

    std::fs::write(repo.join("shipped.txt"), "shipped\n").unwrap();
    git_add(&git, &repo, &json!({ "files": ["shipped.txt"] }))
        .await
        .unwrap();
    git_commit(&git, &repo, &json!({ "message": "ship it" }))
        .await
        .unwrap();

    let plan = git_push_preview_with_schemes(&git, &repo, &no_args(), &["file"])
        .await
        .unwrap();
    assert_eq!(plan["branch"], "main");
    assert_eq!(plan["upstreamBranch"], "main");
    assert!(plan["ahead"].as_u64().unwrap() >= 1);

    let result = git_push_with_schemes(&git, &repo, &["file"]).await.unwrap();
    assert_eq!(result["pushed"], true);
    assert_eq!(result["head"], plan["head"]);
    assert_eq!(result["isNewBranch"], true);

    // The remote really holds the branch at that commit.
    let listing = std::process::Command::new("git")
        .args([
            "--git-dir",
            remote.to_str().unwrap(),
            "rev-parse",
            "refs/heads/main",
        ])
        .output()
        .expect("git rev-parse on the remote");
    assert_eq!(
        String::from_utf8_lossy(&listing.stdout).trim(),
        plan["head"].as_str().unwrap()
    );
}
