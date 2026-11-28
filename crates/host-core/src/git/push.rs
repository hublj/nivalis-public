//! Pushing to a remote, in two steps.
//!
//! A push is the one operation that leaves the machine, so it is the one
//! operation that cannot be a single command. The plan is read offline and
//! shown to the user first; the push itself re-reads the plan and refuses to
//! run when the repository no longer matches what was confirmed.
//!
//! Two defences make the push itself safe:
//!
//! 1. **A scratch repository.** The push runs from a throwaway repository whose
//!    object store points at the real one through `alternates`. The same
//!    commits are sent, but none of the real repository's `.git/config`
//!    travels with it: a repository-scoped `credential.helper`, `core.sshCommand`
//!    or hook is not in effect, because the scratch repository has no such
//!    configuration to inherit.
//! 2. **A transport allowlist.** `GIT_ALLOW_PROTOCOL` carries the protocols a
//!    push may use, so git itself refuses remote helpers (`ext::`, `fd::`) and
//!    local paths even if the URL says otherwise.
//!
//! A push names exactly one ref and is never forced.

use std::path::{Path, PathBuf};

use serde::Serialize;

use super::executor::HardenedGit;
use crate::session_worktrees::git::GitError;

/// The protocols a push may use. `GIT_ALLOW_PROTOCOL` makes git refuse
/// anything else, remote helpers and local paths included.
///
/// `file` is deliberately absent: a local path reaches the machine rather
/// than a server, so it is not a transport a push may use.
pub const ALLOWED_PROTOCOLS: &str = "https:ssh:git";

/// What a push would do, read without touching the network.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PushPlan {
    pub remote: String,
    pub branch: String,
    /// The branch the push updates on the remote.
    pub upstream_branch: String,
    pub scheme: String,
    pub host: String,
    /// The remote as it will be reached, with any password or token removed.
    pub url: String,
    /// The commit the branch is at; it is exactly what is sent.
    pub head: String,
    /// Commits the remote does not have.
    pub ahead: u32,
    /// Commits the last known remote state has and this branch does not. It is
    /// only as fresh as the last fetch.
    pub behind: u32,
}

/// Why a push could not be prepared or completed.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum PushError {
    #[error("当前不在分支上（分离状态），没有可以推送的分支名")]
    DetachedHead,
    #[error("当前分支没有设置远程分支，无法推送")]
    NoUpstream,
    #[error("远程分支已经有全部提交，没有需要推送的内容")]
    NothingToPush,
    #[error("远程地址的协议不在允许范围内，只允许 https、ssh、git")]
    ProtocolNotAllowed,
    #[error("仓库在预览之后发生了变化（分支、远程或提交已改变），请重新确认")]
    PlanChanged,
    #[error("远程拒绝了这次推送（不是快进更新）")]
    Rejected,
    #[error("远程需要身份验证，请先在本机配置好远程仓库的登录方式")]
    AuthRequired,
    #[error("推送失败：{0}")]
    Failed(String),
}

/// The destination a remote URL leads to, read by structure.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Destination {
    pub scheme: String,
    pub host: String,
    /// The URL without a password or token the user may have put in it.
    pub display: String,
}

/// Read a remote URL by structure.
///
/// A URL with a scheme is parsed as one. The scp spelling (`host:path`, no
/// scheme) is ssh. Anything else — a local path, a helper transport, a URL
/// that begins with a dash — is refused: those reach the machine rather than a
/// server, and a helper transport runs a program.
///
/// `allowed_schemes` narrows or widens the accepted schemes. The product
/// passes the transport allowlist it also hands to git; a test may widen it to
/// reach a repository that stands in for a remote.
pub fn classify_with(raw: &str, allowed_schemes: &[&str]) -> Result<Destination, PushError> {
    let raw = raw.trim();
    if raw.is_empty()
        || raw.starts_with('-')
        || raw.contains('\0')
        || raw.contains('\r')
        || raw.contains('\n')
    {
        return Err(PushError::ProtocolNotAllowed);
    }
    if let Some((scheme, _)) = raw.split_once("://") {
        let scheme = scheme.to_ascii_lowercase();
        if !allowed_schemes.contains(&scheme.as_str()) {
            return Err(PushError::ProtocolNotAllowed);
        }
        let (host, display) = split_url(raw, &scheme)?;
        return Ok(Destination {
            scheme,
            host,
            display,
        });
    }
    if let Some(host) = scp_host(raw) {
        return Ok(Destination {
            scheme: "ssh".to_string(),
            host,
            display: raw.to_string(),
        });
    }
    Err(PushError::ProtocolNotAllowed)
}

/// Read a remote URL by structure, against the transports a push may use.
pub fn classify(raw: &str) -> Result<Destination, PushError> {
    classify_with(raw, &["https", "ssh", "git"])
}

/// Pull the host out of a URL and rebuild it without the password.
fn split_url(raw: &str, scheme: &str) -> Result<(String, String), PushError> {
    let rest = raw.split_once("://").map(|(_, rest)| rest).unwrap_or_default();
    let (authority, path) = match rest.find('/') {
        Some(index) => (&rest[..index], &rest[index..]),
        None => (rest, ""),
    };
    // Strip the userinfo: a password or token must never reach the user.
    let (user, host_port) = match authority.rsplit_once('@') {
        Some((user, host)) => (Some(user), host),
        None => (None, authority),
    };
    // A Windows drive letter is a single character before a colon; it is not
    // a host with a port, so the colon is not a port separator here.
    let host = if host_port.len() >= 2
        && host_port.as_bytes()[0].is_ascii_alphabetic()
        && host_port.as_bytes()[1] == b':'
    {
        host_port
    } else {
        host_port.split(':').next().unwrap_or("")
    };
    let host = host.trim_start_matches('[').trim_end_matches(']').to_string();
    if host.is_empty() {
        return Err(PushError::ProtocolNotAllowed);
    }
    let display = match user {
        Some(name) => {
            let name = name.split(':').next().unwrap_or(name);
            format!("{scheme}://{name}@{host_port}{path}")
        }
        None => format!("{scheme}://{host_port}{path}"),
    };
    Ok((host, display))
}

/// The host of `[user@]host:path`.
///
/// The colon must come before any slash, or the text is a path, and a helper
/// spelling `name::rest` is not an address at all.
fn scp_host(raw: &str) -> Option<String> {
    let colon = raw.find(':')?;
    if let Some(slash) = raw.find('/') {
        if slash < colon {
            return None;
        }
    }
    if raw[colon..].starts_with("::") {
        return None;
    }
    let host = &raw[..colon];
    let host = match host.rsplit_once('@') {
        Some((_, host)) => host,
        None => host,
    };
    let host = host.trim_start_matches('[').trim_end_matches(']');
    if host.is_empty()
        || host.contains(' ')
        || host.contains('\t')
        || host.contains('\\')
    {
        return None;
    }
    // A single letter is a drive letter, not a host.
    if host.len() == 1 && host.chars().next().is_some_and(|c| c.is_ascii_alphabetic()) {
        return None;
    }
    Some(host.to_string())
}

/// A throwaway repository whose objects are the real repository's.
///
/// A push from it sends the same commits and nothing of the real repository's
/// configuration comes along.
pub struct Scratch {
    pub dir: PathBuf,
}

impl Scratch {
    /// Build a scratch repository next to the real one and point its object
    /// store at the real repository's objects.
    pub async fn create(git: &HardenedGit, dir: &Path) -> Result<Scratch, String> {
        let common = git
            .run_screened(dir, &["rev-parse", "--git-common-dir"])
            .await
            .map_err(|error| describe(error))?;
        let common = Path::new(common.trim());
        let objects = if common.is_absolute() {
            common.join("objects")
        } else {
            dir.join(common).join("objects")
        };
        let scratch_dir = std::env::temp_dir().join(format!(
            "xueer-push-{}-{}",
            std::process::id(),
            next_id()
        ));
        std::fs::create_dir_all(&scratch_dir).map_err(|error| format!("无法创建临时目录：{error}"))?;
        let init = git
            .run_screened(&scratch_dir, &["init", "-q", "--", "."])
            .await;
        if let Err(error) = init {
            let _ = std::fs::remove_dir_all(&scratch_dir);
            return Err(format!("无法创建临时仓库：{}", describe(error)));
        }
        let alternates = scratch_dir.join(".git").join("objects").join("info").join("alternates");
        if let Some(parent) = alternates.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Err(error) = std::fs::write(&alternates, format!("{}\n", objects.display())) {
            let _ = std::fs::remove_dir_all(&scratch_dir);
            return Err(format!("无法准备临时仓库：{error}"));
        }
        Ok(Scratch { dir: scratch_dir })
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// A counter that keeps two scratch repositories in the same process apart.
fn next_id() -> u64 {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    COUNTER.fetch_add(1, Ordering::Relaxed)
}

/// A program git and ssh call to ask for a credential.
///
/// This one answers nothing and leaves a mark behind, which is how a push that
/// stopped for want of a credential is told from one that failed for another
/// reason.
pub struct AskPass {
    pub program: PathBuf,
    pub marker: PathBuf,
}

impl AskPass {
    pub fn write(dir: &Path) -> Result<AskPass, String> {
        let marker = dir.join("asked");
        let (name, body) = if cfg!(windows) {
            (
                "askpass.cmd",
                "@echo off\r\ntype nul > \"%XUEER_ASKPASS_MARK%\"\r\nexit /b 1\r\n",
            )
        } else {
            (
                "askpass.sh",
                "#!/bin/sh\n: > \"$XUEER_ASKPASS_MARK\"\nexit 1\n",
            )
        };
        let program = dir.join(name);
        std::fs::write(&program, body).map_err(|error| format!("无法准备凭据助手：{error}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o700));
        }
        Ok(AskPass { program, marker })
    }

    /// Whether the transport asked for a credential.
    pub fn asked(&self) -> bool {
        self.marker.exists()
    }
}

/// The one-character flag git `--porcelain` gives a ref's line: `' '` a
/// fast-forward, `'*'` a new ref, `'='` up to date, `'!'` rejected. `0` means
/// no line at all.
pub fn ref_status(porcelain: &str, reference: &str) -> u8 {
    for line in porcelain.lines() {
        let mut fields = line.split('\t');
        let Some(flag) = fields.next() else {
            continue;
        };
        // The first field carries the status in its first character; the rest
        // of it is the old and new hash, which only a fast-forward writes.
        let Some(status) = flag.as_bytes().first().copied() else {
            continue;
        };
        let Some(target) = fields.next() else {
            continue;
        };
        let Some((_, destination)) = target.split_once(':') else {
            continue;
        };
        if destination == reference {
            return status;
        }
    }
    0
}

/// Turn a git failure into text the user can read.
pub fn describe(error: GitError) -> String {
    match error {
        GitError::Failed { stderr, .. } if !stderr.trim().is_empty() => {
            format!("git 命令失败：{}", super::secrets::redact_credentials(stderr.trim()))
        }
        GitError::Failed { args, status, .. } => {
            format!("git 命令失败（{args}，退出码 {status}）")
        }
        GitError::Timeout { secs, .. } => format!("git 命令超时（{secs} 秒）"),
        GitError::Missing => "找不到 git 可执行文件".into(),
        GitError::Spawn(error) => format!("无法启动 git：{error}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn https_urls_are_read_by_structure() {
        let destination = classify("https://github.com/hublj/xueer.git").unwrap();
        assert_eq!(destination.scheme, "https");
        assert_eq!(destination.host, "github.com");
        assert_eq!(destination.display, "https://github.com/hublj/xueer.git");
    }

    #[test]
    fn a_password_in_the_url_is_removed_from_the_display() {
        let destination = classify("https://user:secret@github.com/hublj/xueer.git").unwrap();
        assert_eq!(destination.host, "github.com");
        assert!(!destination.display.contains("secret"));
    }

    #[test]
    fn the_scp_spelling_is_ssh() {
        let destination = classify("git@github.com:hublj/xueer.git").unwrap();
        assert_eq!(destination.scheme, "ssh");
        assert_eq!(destination.host, "github.com");
    }

    #[test]
    fn local_paths_and_helper_transports_are_refused() {
        assert_eq!(classify("/tmp/somewhere"), Err(PushError::ProtocolNotAllowed));
        assert_eq!(classify("../elsewhere"), Err(PushError::ProtocolNotAllowed));
        assert_eq!(
            classify("ext::sh -c 'evil'"),
            Err(PushError::ProtocolNotAllowed)
        );
        assert_eq!(
            classify("fd::7"),
            Err(PushError::ProtocolNotAllowed)
        );
    }

    #[test]
    fn a_url_that_begins_with_a_dash_is_refused() {
        assert_eq!(
            classify("--upload-pack=evil"),
            Err(PushError::ProtocolNotAllowed)
        );
    }

    #[test]
    fn an_unknown_scheme_is_refused() {
        assert_eq!(
            classify("file:///etc/passwd"),
            Err(PushError::ProtocolNotAllowed)
        );
        assert_eq!(
            classify("ftp://example.com/repo"),
            Err(PushError::ProtocolNotAllowed)
        );
    }

    #[test]
    fn a_single_letter_is_a_drive_not_a_host() {
        assert_eq!(classify("c:/repo"), Err(PushError::ProtocolNotAllowed));
    }

    #[test]
    fn the_ref_status_is_read_from_the_porcelain_line() {
        // The shape git actually writes: a flag, a tab, then the refspec, then
        // a tab and a human-readable note.
        let porcelain = "To ../remote.git\n*\trefs/heads/push:refs/heads/main\t[new branch]\n";
        assert_eq!(ref_status(porcelain, "refs/heads/main"), b'*');
        let fast_forward =
            "To ../remote.git\n e75bce5..1717e48\trefs/heads/push:refs/heads/main\n";
        assert_eq!(ref_status(fast_forward, "refs/heads/main"), b' ');
        let rejected = "!\trefs/heads/push:refs/heads/main\trejected\n";
        assert_eq!(ref_status(rejected, "refs/heads/main"), b'!');
        assert_eq!(ref_status("", "refs/heads/main"), 0);
    }
}
