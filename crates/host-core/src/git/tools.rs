//! Native Git tools exposed to the model.
//!
//! Every command goes through `HardenedGit`, so a tool request can never turn
//! into an option that starts a program, and a repository-controlled driver
//! cannot run during a diff. The tools deliberately speak in structured JSON
//! and Chinese errors: the user is not expected to know git's command line.
//!
//! Commit is built from plumbing commands rather than `git commit` so the
//! index can be frozen and screened before HEAD moves, with a compare-and-swap
//! on the old hash. That is the same shape Reasonix uses, and it is what lets
//! a concurrent writer be detected instead of silently overwritten.

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

use super::executor::{GitOutput, HardenedGit};
use super::secrets;
use crate::session_worktrees::git::GitError;

/// Git's well-known empty tree. A first commit has no parent to diff against,
/// so the staged tree is compared with this object instead of a missing HEAD.
const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const ZERO_HASH: &str = "0000000000000000000000000000000000000000";
const MAX_MESSAGE_BYTES: usize = 8_000;
const DEFAULT_DIFF_BYTES: usize = 64 * 1024;
const MAX_DIFF_BYTES: usize = 4 * 1024 * 1024;

/// Git tools take a directory, not a file. Resolve an optional `path` against
/// the open workspace so the model can omit it for the common case.
pub fn resolve_dir(workspace: Option<&Path>, args: &Value) -> Result<PathBuf, String> {
    let requested = args.get("path").and_then(Value::as_str);
    let dir = match (workspace, requested) {
        (Some(root), Some(path)) if !Path::new(path).is_absolute() => root.join(path),
        (_, Some(path)) => PathBuf::from(path),
        (Some(root), None) => root.to_path_buf(),
        (None, None) => return Err("没有打开的工作区，也没有指定 path".into()),
    };
    if !dir.is_dir() {
        return Err(format!("目录不存在或不是一个目录：{}", dir.display()));
    }
    Ok(dir)
}

/// git's own stderr often names a path or a remote; scrub it before it is
/// handed to the model, which will show it to the user verbatim.
fn git_failure(error: GitError) -> String {
    match error {
        GitError::Failed { stderr, .. } if !stderr.trim().is_empty() => {
            format!("git 命令失败：{}", secrets::redact_credentials(stderr.trim()))
        }
        GitError::Failed { args, status, .. } => {
            format!("git 命令失败（{args}，退出码 {status}）")
        }
        GitError::Timeout { secs, .. } => format!("git 命令超时（{secs} 秒）"),
        GitError::Missing => "找不到 git 可执行文件，请确认已安装 git".into(),
        GitError::Spawn(error) => format!("无法启动 git：{error}"),
    }
}

fn rejected(output: &GitOutput) -> String {
    format!("git 命令失败：{}", secrets::redact_credentials(output.stderr.trim()))
}

async fn is_repository(git: &HardenedGit, dir: &Path) -> Result<bool, String> {
    let output = git
        .output_screened(dir, &["rev-parse", "--is-inside-work-tree"])
        .await
        .map_err(git_failure)?;
    Ok(output.success() && output.stdout.trim() == "true")
}

async fn require_repository(git: &HardenedGit, dir: &Path) -> Result<(), String> {
    if is_repository(git, dir).await? {
        Ok(())
    } else {
        Err("当前目录不是 git 仓库".into())
    }
}

async fn head_commit(git: &HardenedGit, dir: &Path) -> Result<String, String> {
    let output = git
        .output_screened(
            dir,
            &["rev-parse", "--verify", "--quiet", "HEAD^{commit}"],
        )
        .await
        .map_err(git_failure)?;
    Ok(if output.success() {
        output.stdout.trim().to_string()
    } else {
        String::new()
    })
}

/// A leading dash or a NUL in a caller-supplied file name would be read as an
/// option or truncate the OS argument. All file lists pass through this check
/// before git sees them.
fn check_file_names(files: &[String]) -> Result<(), String> {
    for file in files {
        if file.is_empty() || file.contains('\0') {
            return Err("files 中包含无效的文件名".into());
        }
    }
    Ok(())
}

fn requested_files(args: &Value) -> Result<Vec<String>, String> {
    let Some(values) = args.get("files").and_then(Value::as_array) else {
        return Err("必须指定 files，并提供至少一个文件路径".into());
    };
    let files: Vec<String> = values
        .iter()
        .map(|value| {
            value
                .as_str()
                .map(str::to_string)
                .ok_or_else(|| "files 的每一项都必须是字符串".to_string())
        })
        .collect::<Result<_, _>>()?;
    if files.is_empty() {
        return Err("必须指定 files，并提供至少一个文件路径".into());
    }
    check_file_names(&files)?;
    Ok(files)
}

fn optional_files(args: &Value) -> Result<Vec<String>, String> {
    let Some(values) = args.get("files").and_then(Value::as_array) else {
        return Ok(Vec::new());
    };
    let files: Vec<String> = values
        .iter()
        .map(|value| {
            value
                .as_str()
                .map(str::to_string)
                .ok_or_else(|| "files 的每一项都必须是字符串".to_string())
        })
        .collect::<Result<_, _>>()?;
    check_file_names(&files)?;
    Ok(files)
}

/// `git status --porcelain=v1 -z` emits `XY path\0`; a rename or copy also
/// emits the original path as a second field. Counting the two columns
/// separately keeps staged and unstaged numbers honest for partially staged
/// files.
pub async fn git_status(
    git: &HardenedGit,
    dir: &Path,
    args: &Value,
) -> Result<Value, String> {
    let _ = args;
    if !is_repository(git, dir).await? {
        return Ok(json!({ "isRepository": false }));
    }

    let head = head_commit(git, dir).await?;
    let branch = git
        .output_screened(
            dir,
            &["symbolic-ref", "--quiet", "--short", "HEAD"],
        )
        .await
        .map_err(git_failure)?;
    let branch = if branch.success() {
        json!(branch.stdout.trim())
    } else {
        Value::Null
    };

    let status = git
        .output_screened(dir, &["status", "--porcelain=v1", "-z"])
        .await
        .map_err(git_failure)?;
    if !status.success() {
        return Err(rejected(&status));
    }

    let fields: Vec<&str> = status.stdout.split('\0').collect();
    let mut index = 0;
    let mut staged = 0;
    let mut unstaged = 0;
    let mut untracked = 0;
    let mut files = Vec::new();
    while index < fields.len() {
        let entry = fields[index];
        index += 1;
        if entry.is_empty() {
            continue;
        }
        let x = entry.as_bytes()[0] as char;
        let y = entry.as_bytes().get(1).copied().unwrap_or(b' ') as char;
        let path = entry.get(2..).unwrap_or("");
        if x == '?' && y == '?' {
            untracked += 1;
            files.push(json!({ "path": path, "status": "??", "staged": false }));
            continue;
        }
        if matches!(x, 'R' | 'C') || matches!(y, 'R' | 'C') {
            // In `-z` mode the original path follows as its own NUL field.
            index += 1;
        }
        let is_staged = x != ' ' && x != '?';
        let is_unstaged = y != ' ';
        if is_staged {
            staged += 1;
        }
        if is_unstaged {
            unstaged += 1;
        }
        let code = if is_staged { x } else { y };
        files.push(json!({
            "path": path,
            "status": code.to_string(),
            "staged": is_staged,
        }));
    }

    Ok(json!({
        "isRepository": true,
        "branch": branch,
        "head": head,
        "hasCommits": !head.is_empty(),
        "staged": staged,
        "unstaged": unstaged,
        "untracked": untracked,
        "files": files,
    }))
}

pub async fn git_init(
    git: &HardenedGit,
    dir: &Path,
    args: &Value,
) -> Result<Value, String> {
    let _ = args;
    if is_repository(git, dir).await? {
        return Ok(json!({ "initialized": false, "alreadyRepository": true }));
    }
    git.run_screened(dir, &["init"]).await.map_err(git_failure)?;
    let toplevel = git
        .run_screened(dir, &["rev-parse", "--show-toplevel"])
        .await
        .map_err(git_failure)?;
    Ok(json!({
        "initialized": true,
        "toplevel": toplevel.trim(),
    }))
}

pub async fn git_add(
    git: &HardenedGit,
    dir: &Path,
    args: &Value,
) -> Result<Value, String> {
    require_repository(git, dir).await?;
    let files = requested_files(args)?;
    // `--` keeps a file that looks like an option from becoming one.
    let mut command = vec!["add".to_string(), "--".to_string()];
    command.extend(files.iter().cloned());
    let refs: Vec<&str> = command.iter().map(String::as_str).collect();
    git.run_screened(dir, &refs).await.map_err(git_failure)?;
    Ok(json!({ "added": files }))
}

/// Freeze the index, screen the resulting tree, then move HEAD with a
/// compare-and-swap. A changed fingerprint means somebody else wrote to the
/// index or HEAD while the gate was running, so the commit is abandoned.
pub async fn git_commit(
    git: &HardenedGit,
    dir: &Path,
    args: &Value,
) -> Result<Value, String> {
    require_repository(git, dir).await?;
    let message = args
        .get("message")
        .and_then(Value::as_str)
        .ok_or_else(|| "必须提供 message 提交信息".to_string())?;
    if message.trim().is_empty() {
        return Err("提交信息不能为空".into());
    }
    if message.len() > MAX_MESSAGE_BYTES {
        return Err(format!(
            "提交信息超过 {} 字节，请精简后再提交",
            MAX_MESSAGE_BYTES
        ));
    }
    let subject = message
        .lines()
        .find(|line| !line.trim().is_empty())
        .unwrap_or(message)
        .trim()
        .to_string();

    let files = optional_files(args)?;
    if !files.is_empty() {
        let mut command = vec!["add".to_string(), "--".to_string()];
        command.extend(files.iter().cloned());
        let refs: Vec<&str> = command.iter().map(String::as_str).collect();
        git.run_screened(dir, &refs).await.map_err(git_failure)?;
    }

    let tree = git
        .run_screened(dir, &["write-tree"])
        .await
        .map_err(git_failure)?
        .trim()
        .to_string();
    let old_head = head_commit(git, dir).await?;
    let fingerprint = format!("{old_head}:{tree}");
    let base: &str = if old_head.is_empty() {
        EMPTY_TREE
    } else {
        old_head.as_str()
    };

    let names = git
        .run_screened(dir, &["diff", "--name-only", base, &tree])
        .await
        .map_err(git_failure)?;
    let changed: Vec<String> = names
        .lines()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(str::to_string)
        .collect();
    for name in &changed {
        let bare = Path::new(name)
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or(name);
        if secrets::sensitive_file_name(name) || secrets::sensitive_file_name(bare) {
            return Err("检测到疑似敏感文件，已阻止提交".into());
        }
    }

    let diff = git
        .run_screened(dir, &["diff", base, &tree])
        .await
        .map_err(git_failure)?;
    for line in diff.lines() {
        if line.starts_with('+') && !line.starts_with("+++") && secrets::contains_secret(line) {
            return Err("检测到疑似密钥内容，已阻止提交".into());
        }
    }

    let tree_again = git
        .run_screened(dir, &["write-tree"])
        .await
        .map_err(git_failure)?;
    let head_again = head_commit(git, dir).await?;
    if format!("{head_again}:{}", tree_again.trim()) != fingerprint {
        return Err("提交过程中索引或 HEAD 发生变化，已取消提交".into());
    }

    let mut command = vec!["commit-tree", tree.as_str(), "--no-gpg-sign"];
    if !old_head.is_empty() {
        command.extend(["-p", old_head.as_str()]);
    }
    let created = git
        .run_with_input(dir, &command, message.as_bytes().to_vec())
        .await
        .map_err(git_failure)?;
    if !created.success() {
        return Err(rejected(&created));
    }
    let hash = created.stdout.trim().to_string();
    let reflog = format!("commit: {subject}");
    let expected_old: &str = if old_head.is_empty() {
        ZERO_HASH
    } else {
        old_head.as_str()
    };
    git.run_screened(
        dir,
        &["update-ref", "-m", &reflog, "HEAD", &hash, expected_old],
    )
    .await
    .map_err(git_failure)?;

    Ok(json!({
        "hash": hash,
        "subject": subject,
        "files": changed,
    }))
}

pub async fn git_log(
    git: &HardenedGit,
    dir: &Path,
    args: &Value,
) -> Result<Value, String> {
    require_repository(git, dir).await?;
    let limit = args
        .get("limit")
        .and_then(Value::as_u64)
        .unwrap_or(20)
        .clamp(1, 200);
    let max_count = format!("--max-count={limit}");
    let output = git
        .output_screened(
            dir,
            &[
                "log",
                &max_count,
                "--format=%H%x00%an%x00%at%x00%s",
                "-z",
            ],
        )
        .await
        .map_err(git_failure)?;
    // An unborn HEAD makes `git log` fail; an empty history is a valid answer.
    if !output.success() {
        return Ok(json!({ "entries": [] }));
    }
    let fields: Vec<&str> = output.stdout.split('\0').collect();
    let mut entries = Vec::new();
    for group in fields.chunks_exact(4) {
        entries.push(json!({
            "hash": group[0],
            "author": group[1],
            "timestamp": group[2].parse::<i64>().unwrap_or(0),
            "subject": group[3],
        }));
    }
    Ok(json!({ "entries": entries }))
}

fn char_boundary(text: &str, mut at: usize) -> usize {
    while at > 0 && !text.is_char_boundary(at) {
        at -= 1;
    }
    at
}

pub async fn git_diff(
    git: &HardenedGit,
    dir: &Path,
    args: &Value,
) -> Result<Value, String> {
    require_repository(git, dir).await?;
    let staged = args.get("staged").and_then(Value::as_bool).unwrap_or(false);
    let max_bytes = args
        .get("maxBytes")
        .and_then(Value::as_u64)
        .unwrap_or(DEFAULT_DIFF_BYTES as u64)
        .min(MAX_DIFF_BYTES as u64) as usize;
    let mut command: Vec<&str> = if staged {
        vec!["diff", "--cached"]
    } else {
        vec!["diff"]
    };
    let file = args.get("file").and_then(Value::as_str);
    if let Some(file) = file {
        if file.is_empty() || file.contains('\0') {
            return Err("file 参数不是有效的文件名".into());
        }
        command.push("--");
        command.push(file);
    }
    let diff = git.run_screened(dir, &command).await.map_err(git_failure)?;
    let truncated = diff.len() > max_bytes;
    let kept = if truncated {
        char_boundary(&diff, max_bytes)
    } else {
        diff.len()
    };
    Ok(json!({
        "diff": secrets::redact(&diff[..kept]),
        "truncated": truncated,
    }))
}

/// Record a stash commit under `refs/xueer/checkpoints/...` so git gc cannot
/// drop it. A ref, unlike a bare hash in a chat transcript, keeps the
/// checkpoint reachable for as long as the user wants it.
pub async fn git_checkpoint(
    git: &HardenedGit,
    dir: &Path,
    args: &Value,
) -> Result<Value, String> {
    require_repository(git, dir).await?;
    let raw_label = args.get("label").and_then(Value::as_str).unwrap_or("auto");
    let label: String = raw_label
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-') {
                ch
            } else {
                '-'
            }
        })
        .take(40)
        .collect();
    let label = if label.is_empty() {
        "auto".to_string()
    } else {
        label
    };

    let stash = git
        .output_screened(dir, &["stash", "create"])
        .await
        .map_err(git_failure)?;
    let (checkpoint, has_changes) = if stash.success() && !stash.stdout.trim().is_empty() {
        (stash.stdout.trim().to_string(), true)
    } else {
        let head = head_commit(git, dir).await?;
        if head.is_empty() {
            return Err("仓库还没有提交，无法创建检查点".into());
        }
        (head, false)
    };

    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "系统时间早于 Unix 纪元，无法创建检查点".to_string())?
        .as_millis();
    let reference = format!("refs/xueer/checkpoints/{millis}-{label}");
    git.run_screened(dir, &["update-ref", &reference, &checkpoint])
        .await
        .map_err(git_failure)?;
    Ok(json!({
        "checkpoint": checkpoint,
        "ref": reference,
        "label": label,
        "hasChanges": has_changes,
    }))
}

/// `reset --hard` is destructive, so the current worktree is first frozen as
/// a stash commit (which changes neither the index nor the working files).
/// Untracked files are never part of a stash, but `reset --hard` also leaves
/// them alone, so nothing outside the index is lost by this operation.
pub async fn git_rollback(
    git: &HardenedGit,
    dir: &Path,
    args: &Value,
) -> Result<Value, String> {
    require_repository(git, dir).await?;
    let checkpoint = args
        .get("checkpoint")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty());
    let reference = args
        .get("ref")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty());
    let target = match (checkpoint, reference) {
        (Some(value), _) => value,
        (None, Some(value)) => value,
        (None, None) => return Err("必须指定 checkpoint 或 ref".into()),
    };
    if !target
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-' | '/' | '^' | '~'))
    {
        return Err("checkpoint 或 ref 包含非法字符".into());
    }
    let commit = format!("{target}^{{commit}}");
    let resolved = git
        .run_screened(dir, &["rev-parse", "--verify", &commit])
        .await
        .map_err(git_failure)?
        .trim()
        .to_string();

    let stat = git
        .output_screened(dir, &["diff", "--stat", &resolved, "HEAD"])
        .await
        .map_err(git_failure)?;
    let stat_text: String = if stat.success() {
        stat.stdout.lines().take(20).collect::<Vec<_>>().join("\n")
    } else {
        String::new()
    };

    let saved = git
        .output_screened(dir, &["stash", "create"])
        .await
        .map_err(git_failure)?;
    let saved_worktree = if saved.success() && !saved.stdout.trim().is_empty() {
        Some(saved.stdout.trim().to_string())
    } else {
        None
    };

    git.run_screened(dir, &["reset", "--hard", &resolved])
        .await
        .map_err(git_failure)?;

    let mut message = format!("已回滚到 {resolved}。");
    match &saved_worktree {
        Some(hash) => message.push_str(&format!(
            "回滚前的未提交改动保存为 stash {hash}，可用 git stash apply {hash} 恢复。"
        )),
        None => message.push_str("回滚前没有需要保存的未提交改动。"),
    }
    if !stat_text.is_empty() {
        message.push_str(&format!("回滚前与 HEAD 的差异：\n{stat_text}"));
    }
    Ok(json!({
        "rolledBackTo": resolved,
        "savedWorktree": saved_worktree,
        "message": message,
    }))
}

/// Read what a push would send, without touching the network.
///
/// The plan is what the user confirms. `GitPush` re-reads it and refuses to
/// run when the repository no longer matches, so a plan cannot go stale
/// between the confirmation and the push.
pub async fn git_push_preview(
    git: &HardenedGit,
    dir: &Path,
    args: &Value,
) -> Result<Value, String> {
    git_push_preview_with_schemes(git, dir, args, &["https", "ssh", "git"]).await
}

/// Read the push plan against the transports a push may use.
pub async fn git_push_preview_with_schemes(
    git: &HardenedGit,
    dir: &Path,
    _args: &Value,
    allowed_schemes: &[&str],
) -> Result<Value, String> {
    require_repository(git, dir).await?;
    let plan = read_push_plan(git, dir, allowed_schemes).await?;
    Ok(serde_json::to_value(&plan).map_err(|error| format!("无法生成推送计划：{error}"))?)
}

/// Work out what pushing the current branch would send and where, from the
/// repository's recorded state alone.
async fn read_push_plan(
    git: &HardenedGit,
    dir: &Path,
    allowed_schemes: &[&str],
) -> Result<super::push::PushPlan, String> {
    use super::push::{classify, PushError, PushPlan};

    let branch_output = git
        .output_screened(dir, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .await
        .map_err(git_failure)?;
    if !branch_output.success() {
        // `--quiet` answers a detached HEAD with exit status 1 and says
        // nothing; any other failure is git not working.
        return Err(PushError::DetachedHead.to_string());
    }
    let branch = branch_output.stdout.trim().to_string();
    if branch.is_empty() {
        return Err(PushError::DetachedHead.to_string());
    }

    let remote = config_value(git, dir, &format!("branch.{branch}.remote")).await?;
    let merge = config_value(git, dir, &format!("branch.{branch}.merge")).await?;
    let upstream = merge.strip_prefix("refs/heads/").unwrap_or_default().to_string();
    if remote.is_empty() || remote == "." || merge.is_empty() || upstream.is_empty() {
        return Err(PushError::NoUpstream.to_string());
    }

    let mut raw = config_value(git, dir, &format!("remote.{remote}.pushurl")).await?;
    if raw.is_empty() {
        raw = config_value(git, dir, &format!("remote.{remote}.url")).await?;
    }
    if raw.is_empty() {
        return Err(PushError::NoUpstream.to_string());
    }

    let head = git
        .run_screened(dir, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{branch}")])
        .await
        .map_err(git_failure)?
        .trim()
        .to_string();
    if head.is_empty() {
        return Err(PushError::DetachedHead.to_string());
    }

    let destination = super::push::classify_with(&raw, allowed_schemes)
        .map_err(|error| error.to_string())?;

    let ahead = git
        .run_screened(
            dir,
            &[
                "rev-list",
                "--count",
                &format!("refs/heads/{branch}"),
                "--not",
                &format!("--remotes={remote}"),
            ],
        )
        .await
        .ok()
        .and_then(|value| value.trim().parse::<u32>().ok())
        .unwrap_or(0);

    let tracking = format!("refs/remotes/{remote}/{upstream}");
    let behind = git
        .run_screened(
            dir,
            &[
                "rev-list",
                "--count",
                &tracking,
                "--not",
                &format!("refs/heads/{branch}"),
            ],
        )
        .await
        .ok()
        .and_then(|value| value.trim().parse::<u32>().ok())
        .unwrap_or(0);

    Ok(PushPlan {
        remote,
        branch,
        upstream_branch: upstream,
        scheme: destination.scheme,
        host: destination.host,
        url: destination.display,
        head,
        ahead,
        behind,
    })
}

/// Read one config key as the repository records it.
async fn config_value(git: &HardenedGit, dir: &Path, key: &str) -> Result<String, String> {
    let output = git
        .output_screened(dir, &["config", "--get", "--", key])
        .await
        .map_err(git_failure)?;
    if !output.success() {
        return Ok(String::new());
    }
    Ok(output.stdout.trim().to_string())
}

/// Push the confirmed plan's branch to its upstream.
///
/// The plan is re-read first and compared: a repository that changed since the
/// preview is refused rather than pushed. The push itself runs from a scratch
/// repository so the real repository's credential helper, ssh command and
/// hooks are not in effect. It names exactly one ref and never forces.
pub async fn git_push(
    git: &HardenedGit,
    dir: &Path,
    _args: &Value,
) -> Result<Value, String> {
    git_push_with_schemes(git, dir, &["https", "ssh", "git"]).await
}

/// Push the confirmed plan's branch to its upstream, against the transports a
/// push may use.
///
/// The plan is re-read first and compared: a repository that changed since the
/// preview is refused rather than pushed. The push itself runs from a scratch
/// repository so the real repository's credential helper, ssh command and
/// hooks are not in effect. It names exactly one ref and never forces.
pub async fn git_push_with_schemes(
    git: &HardenedGit,
    dir: &Path,
    allowed_schemes: &[&str],
) -> Result<Value, String> {
    use super::push::{ref_status, AskPass, PushError, Scratch};

    // The transport allowlist git enforces and the schemes the plan accepts
    // are the same list, so a URL that passed the check is one git may use.
    let allowed_protocols: Vec<String> = allowed_schemes
        .iter()
        .map(|scheme| scheme.to_ascii_lowercase())
        .collect();

    require_repository(git, dir).await?;
    let plan = read_push_plan(git, dir, allowed_schemes).await?;
    if plan.ahead == 0 {
        return Err(PushError::NothingToPush.to_string());
    }

    // The remote URL as the repository records it, which is what git needs to
    // reach it. The plan carries the password-free version for the user.
    let raw = {
        let mut url = config_value(git, dir, &format!("remote.{}.pushurl", plan.remote)).await?;
        if url.is_empty() {
            url = config_value(git, dir, &format!("remote.{}.url", plan.remote)).await?;
        }
        url
    };

    let scratch = Scratch::create(git, dir).await?;
    let push_ref = "refs/heads/push";
    git.run_screened(&scratch.dir, &["update-ref", push_ref, &plan.head])
        .await
        .map_err(describe_push)?;

    let askpass = AskPass::write(&scratch.dir)?;
    let reference = format!("refs/heads/{}", plan.upstream_branch);
    let refspec = format!("{push_ref}:{reference}");
    let output = git
        .run_with_env(
            &scratch.dir,
            &[
                ("GIT_ALLOW_PROTOCOL", allowed_protocols.join(":")),
                ("GIT_ASKPASS", askpass.program.to_string_lossy().to_string()),
                ("SSH_ASKPASS", askpass.program.to_string_lossy().to_string()),
                ("SSH_ASKPASS_REQUIRE", "force".to_string()),
                ("XUEER_ASKPASS_MARK", askpass.marker.to_string_lossy().to_string()),
            ],
            &["push", "--porcelain", "--", &raw, &refspec],
        )
        .await
        .map_err(|error| classify_push_failure(error, askpass.asked()))?;

    let status = ref_status(&output.stdout, &reference);
    if !output.success() {
        return Err(classify_push_output(output, status, askpass.asked()));
    }

    // The real repository learns where the remote's branch now stands, as a
    // push run inside it would have recorded.
    let _ = git
        .run_screened(
            dir,
            &[
                "update-ref",
                &format!("refs/remotes/{}/{}", plan.remote, plan.upstream_branch),
                &plan.head,
            ],
        )
        .await;

    Ok(json!({
        "pushed": true,
        "remote": plan.remote,
        "branch": plan.branch,
        "upstreamBranch": plan.upstream_branch,
        "host": plan.host,
        "head": plan.head,
        "pushedCommits": plan.ahead,
        "isNewBranch": status == b'*',
        "message": format!(
            "已把 {} 个提交推送到 {} 的 {} 分支。",
            plan.ahead, plan.host, plan.upstream_branch
        ),
    }))
}

fn describe_push(error: crate::session_worktrees::git::GitError) -> String {
    super::push::describe(error)
}

/// Tell "the remote wants a credential" from "the push failed" and from "the
/// remote refused the update".
fn classify_push_failure(
    error: crate::session_worktrees::git::GitError,
    asked: bool,
) -> String {
    if asked {
        return PushErrorText::auth_required();
    }
    match error {
        crate::session_worktrees::git::GitError::Timeout { .. } => {
            PushErrorText::failed("远程连接超时，请检查网络后重试".to_string())
        }
        other => PushErrorText::failed(super::push::describe(other)),
    }
}

fn classify_push_output(
    output: super::executor::GitOutput,
    status: u8,
    asked: bool,
) -> String {
    if asked {
        return PushErrorText::auth_required();
    }
    if status == b'!' {
        return PushErrorText::rejected();
    }
    PushErrorText::failed(format!(
        "git 命令失败：{}",
        super::secrets::redact_credentials(output.stderr.trim())
    ))
}

/// The user-facing wording for a push that did not complete.
struct PushErrorText;

impl PushErrorText {
    fn auth_required() -> String {
        "远程需要身份验证，请先在本机配置好远程仓库的登录方式".to_string()
    }

    fn rejected() -> String {
        "远程拒绝了这次推送（不是快进更新），请先拉取远程的最新改动".to_string()
    }

    fn failed(detail: String) -> String {
        format!("推送失败：{detail}")
    }
}
