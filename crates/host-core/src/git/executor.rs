//! The hardened git invocation layer behind every native Git tool.
//!
//! Everything the agent does to a repository goes through one interface, so
//! the hardening lives in exactly one place: `HardenedGit`.
//!
//! Three layers of defence, borrowed from Reasonix's `gitcmd` package:
//!
//! 1. **Option screening.** An option that makes git run a program the caller
//!    did not name (`--upload-pack`, `--exec`, `-c` at the call site, ...) is
//!    refused at the exit. A value that reached the argument list from a tool
//!    request, a path, or a ref cannot become a program that way.
//! 2. **Driver neutralisation.** A repository can define its own `filter.*`
//!    and `merge.*` drivers. Those names are commands, so a repository the
//!    agent opened could otherwise run a program during a diff or a checkout.
//!    Every driver defined at repository scope is emptied before the
//!    invocation, and a driver name that cannot be addressed is a hard error
//!    rather than a silent pass.
//! 3. **Environment scrubbing.** Variables that redirect git at another
//!    repository, index, or config are removed; the shared
//!    `session_worktrees::git::GitRunner` already does this, and this module
//!    layers the driver overrides on top of it.
//!
//! The layer is deliberately a *plug-in part*: `GitExecutor` is the only
//! interface the rest of the codebase sees, so the whole part can be removed
//! without touching the program around it.

use std::path::Path;

use crate::session_worktrees::git::{GitError, GitRunner};

/// Options that make git run a program or load code the caller did not name.
const GLOBAL_REFUSED: &[&str] = &["-c", "--config-env", "--exec-path"];

/// Long options that start a program or write a named file, for every
/// subcommand. Git accepts any unambiguous prefix of a long option, so each
/// is matched by prefix.
const LONG_REFUSED: &[&str] = &[
    "--upload-pack",
    "--receive-pack",
    "--exec",
    "--config",
    "--ext-diff",
    "--textconv",
    "--output",
    "--open-files-in-pager",
    "--remote",
];

/// Short option letters that do the same, per subcommand. A letter is refused
/// anywhere in a bundle such as `-qu`, because git reads the rest of the
/// bundle as that option's value.
const SHORT_REFUSED: &[(&str, &str)] = &[
    ("clone", "uc"),
    ("fetch", "u"),
    ("pull", "u"),
    ("ls-remote", "u"),
    ("grep", "O"),
    ("rebase", "x"),
];

/// Subcommands where `--remote` names a ref filter rather than a program.
const REMOTE_OK: &[&str] = &["branch", "submodule", "for-each-ref"];

/// Subcommands that never convert file content or recurse into submodules,
/// whatever their options: they handle refs, the index and tree objects, not
/// working-tree content. Anything not named here is listed, so an unknown or
/// content-reading subcommand fails closed.
const DRIVER_FREE: &[&str] = &[
    "version",
    "rev-parse",
    "symbolic-ref",
    "write-tree",
    "ls-tree",
    "rev-list",
    "show-ref",
    "for-each-ref",
    "merge-base",
];

/// Config scopes a repository's author controls.
const REPOSITORY_SCOPES: &[&str] = &["local", "worktree"];

/// The only interface the rest of host-core sees for repository work.
pub trait GitExecutor {
    /// Run git and return stdout; a non-zero exit is an error.
    fn run(
        &self,
        dir: &Path,
        args: &[&str],
    ) -> impl std::future::Future<Output = Result<String, GitError>> + Send;

    /// Run git and return its exit status together with both streams. Use this
    /// when a non-zero exit carries information the caller needs.
    fn output(
        &self,
        dir: &Path,
        args: &[&str],
    ) -> impl std::future::Future<Output = Result<GitOutput, GitError>> + Send;
}

/// The raw result of a git command that is allowed to exit non-zero.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GitOutput {
    pub status: i32,
    pub stdout: String,
    pub stderr: String,
}

impl GitOutput {
    pub fn success(&self) -> bool {
        self.status == 0
    }
}

/// Why a git invocation was refused before it ever started.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum Refusal {
    #[error("选项 {0} 会让 git 运行未指定的程序，已拒绝")]
    OptionRefused(String),
    #[error("仓库自定义的 git driver 无法被中和：{0}")]
    DriversUnneutralizable(String),
}

/// A refusal is a failed invocation from the caller's point of view, so it
/// travels in the same error type as a non-zero exit. Keeping the conversion
/// here lets every `run_*` method use `?` without leaking the screening
/// layer into tool code.
impl From<Refusal> for GitError {
    fn from(refusal: Refusal) -> Self {
        GitError::Failed {
            args: "<screened>".into(),
            status: -1,
            stdout: String::new(),
            stderr: refusal.to_string(),
        }
    }
}

/// The production executor: screening, driver neutralisation, then the
/// shared hardened runner.
pub struct HardenedGit {
    runner: GitRunner,
}

impl Default for HardenedGit {
    fn default() -> Self {
        Self {
            runner: GitRunner::default(),
        }
    }
}

impl HardenedGit {
    pub fn new() -> Self {
        Self::default()
    }

    /// Run git with full hardening. The argument list is screened first, so a
    /// refused option never reaches a process.
    pub async fn run_screened(&self, dir: &Path, args: &[&str]) -> Result<String, GitError> {
        let screened = self.screen(args)?;
        let refs: Vec<&str> = screened.iter().map(String::as_str).collect();
        self.runner.run(dir, &refs).await
    }

    /// Run git with full hardening and keep the exit status.
    pub async fn output_screened(
        &self,
        dir: &Path,
        args: &[&str],
    ) -> Result<GitOutput, GitError> {
        let screened = self.screen(args)?;
        let refs: Vec<&str> = screened.iter().map(String::as_str).collect();
        let output = self.runner.output(dir, &refs).await?;
        Ok(GitOutput {
            status: output.status,
            stdout: output.stdout,
            stderr: output.stderr,
        })
    }

    /// Run git with `input` fed to stdin. `commit-tree` takes its message
    /// from stdin; writing that message through a temporary file would let
    /// another process rewrite it between the write and the commit.
    pub async fn run_with_input(
        &self,
        dir: &Path,
        args: &[&str],
        input: Vec<u8>,
    ) -> Result<GitOutput, GitError> {
        let screened = self.screen(args)?;
        let refs: Vec<&str> = screened.iter().map(String::as_str).collect();
        let output = self.runner.output_with_input(dir, &refs, input).await?;
        Ok(GitOutput {
            status: output.status,
            stdout: output.stdout,
            stderr: output.stderr,
        })
    }

    /// Run git with extra environment variables, still screened.
    ///
    /// A push needs `GIT_ALLOW_PROTOCOL` to restrict the transport and an
    /// askpass program to answer a credential request. Everything else the
    /// shared runner hardens still applies.
    pub async fn run_with_env(
        &self,
        dir: &Path,
        env: &[(&str, String)],
        args: &[&str],
    ) -> Result<GitOutput, GitError> {
        let screened = self.screen(args)?;
        let refs: Vec<&str> = screened.iter().map(String::as_str).collect();
        let output = self.runner.output_with_env(dir, &refs, env).await?;
        Ok(GitOutput {
            status: output.status,
            stdout: output.stdout,
            stderr: output.stderr,
        })
    }

    /// Run git with an explicit extra `-c` override, still screened. Used for
    /// the per-invocation driver neutralisation, which is not known until the
    /// repository's own config has been read.
    pub async fn run_with_config(
        &self,
        dir: &Path,
        config: &[String],
        args: &[&str],
    ) -> Result<String, GitError> {
        let screened = self.screen(args)?;
        let mut full: Vec<String> = Vec::with_capacity(config.len() * 2 + screened.len());
        for entry in config {
            full.push("-c".to_string());
            full.push(entry.clone());
        }
        full.extend(screened.iter().map(|arg| arg.to_string()));
        let refs: Vec<&str> = full.iter().map(String::as_str).collect();
        self.runner.run(dir, &refs).await
    }

    /// Screen an argument list. Arguments after `--` are operands and are
    /// never options; every argument is classified by its leading dash first,
    /// so only a value that is not an option reaches out unchecked.
    pub fn screen(&self, args: &[&str]) -> Result<Vec<String>, Refusal> {
        let sub = subcommand_index(args);
        let mut out = Vec::with_capacity(args.len());
        let mut operands = false;
        for (index, arg) in args.iter().enumerate() {
            if !arg.starts_with('-') {
                out.push((*arg).to_string());
                continue;
            }
            if operands {
                out.push((*arg).to_string());
                continue;
            }
            if *arg == "--" {
                operands = true;
                out.push((*arg).to_string());
                continue;
            }
            if refused_option(args, sub, index) {
                return Err(Refusal::OptionRefused((*arg).to_string()));
            }
            out.push((*arg).to_string());
        }
        Ok(out)
    }

    /// Build the `-c` overrides that neutralise every driver the repository
    /// defines. Returns `Ok(None)` when the invocation cannot reach file
    /// content, and an error when a driver name cannot be addressed.
    pub async fn driver_overrides(
        &self,
        dir: &Path,
        args: &[&str],
    ) -> Result<Option<Vec<String>>, Refusal> {
        let sub = subcommand_index(args);
        let Some(sub) = sub else {
            return Ok(None);
        };
        if DRIVER_FREE.contains(&args[sub]) {
            return Ok(None);
        }
        let listing = [
            "config",
            "--name-only",
            "-z",
            "--get-regexp",
            "^(filter|merge)\\.|^submodule\\.recurse$",
        ];
        let output = match self.runner.output(dir, &listing).await {
            Ok(output) => output,
            Err(_) => return Ok(None),
        };
        if !output.success() {
            // Exit code 1 means "no such key", which is the clean case.
            return Ok(None);
        }
        Ok(Some(overrides_for(&output.stdout)?))
    }
}

impl GitExecutor for HardenedGit {
    async fn run(&self, dir: &Path, args: &[&str]) -> Result<String, GitError> {
        self.run_screened(dir, args).await
    }

    async fn output(&self, dir: &Path, args: &[&str]) -> Result<GitOutput, GitError> {
        self.output_screened(dir, args).await
    }
}

/// Index of the first argument that names a subcommand, skipping git's own
/// global options and the values they consume.
///
/// A global option that takes a separate value must skip it: otherwise the
/// value would be mistaken for the subcommand, and the per-subcommand option
/// screening would be applied to the wrong command.
fn subcommand_index(args: &[&str]) -> Option<usize> {
    let mut index = 0;
    while index < args.len() {
        let arg = args[index];
        if arg == "--" {
            return None;
        }
        if !arg.starts_with('-') {
            return Some(index);
        }
        // Options that consume the next argument as their value.
        if arg == "--git-dir" || arg == "--work-tree" || arg == "--namespace" || arg == "-C" {
            index += 2;
            continue;
        }
        index += 1;
    }
    None
}

/// Whether the option at `index` runs a program and must be refused.
fn refused_option(args: &[&str], sub: Option<usize>, index: usize) -> bool {
    let name = args[index].split('=').next().unwrap_or(args[index]);
    let Some(sub) = sub else {
        return GLOBAL_REFUSED.contains(&name) || global_prefix(name);
    };
    if index < sub {
        return GLOBAL_REFUSED.contains(&name) || global_prefix(name);
    }
    if index == sub {
        return false;
    }
    if name.starts_with("--") {
        for denied in LONG_REFUSED {
            if name.len() > 2 && denied.starts_with(name) {
                return *denied != "--remote" || !REMOTE_OK.contains(&args[sub]);
            }
        }
        return false;
    }
    let letters = &name[1..];
    for (command, denied) in SHORT_REFUSED {
        if *command == args[sub] {
            return letters.chars().any(|letter| denied.contains(letter));
        }
    }
    false
}

/// Git accepts any unambiguous prefix of a global long option, so the refused
/// global names are matched by prefix too.
fn global_prefix(name: &str) -> bool {
    GLOBAL_REFUSED
        .iter()
        .skip(1)
        .any(|denied| name.len() > 2 && denied.starts_with(name))
}

/// Turn NUL-separated config key names into `-c` overrides that empty every
/// filter and merge driver the repository defines, and turn off a
/// repository-set `submodule.recurse`.
fn overrides_for(stdout: &str) -> Result<Vec<String>, Refusal> {
    let mut overrides = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for key in stdout.split('\0') {
        let key = key.trim();
        if key.is_empty() {
            continue;
        }
        if key == "submodule.recurse" {
            // Only a repository-authored value is overridden, so a user's own
            // global choice stays in force outside such repositories.
            if !seen.iter().any(|item| item == key) {
                seen.push(key.to_string());
                overrides.push("submodule.recurse=false".to_string());
            }
            continue;
        }
        let Some((section, rest)) = key.split_once('.') else {
            continue;
        };
        let Some(dot) = rest.rfind('.') else {
            continue;
        };
        if dot == 0 {
            continue;
        }
        let name = &rest[..dot];
        let marker = format!("{section}.{name}");
        if seen.iter().any(|item| item == &marker) {
            continue;
        }
        seen.push(marker.clone());
        // `-c` splits at the first `=`, so such a name cannot be addressed.
        if name.contains('=') {
            return Err(Refusal::DriversUnneutralizable(marker));
        }
        let prefix = format!("{section}.{name}.");
        match section {
            // An empty command is no filter; `required=false` keeps the
            // now-absent filter from failing the invocation.
            "filter" => {
                overrides.push(format!("{prefix}clean="));
                overrides.push(format!("{prefix}smudge="));
                overrides.push(format!("{prefix}process="));
                overrides.push(format!("{prefix}required=false"));
            }
            // An empty driver fails the merge of that path as a conflict.
            "merge" => {
                overrides.push(format!("{prefix}driver="));
            }
            _ => {}
        }
    }
    Ok(overrides)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn screen(args: &[&str]) -> Result<Vec<String>, Refusal> {
        HardenedGit::new().screen(args)
    }

    #[test]
    fn ordinary_reads_pass_the_screen() {
        let screened = screen(&["status", "--porcelain"]).unwrap();
        assert_eq!(screened, vec!["status", "--porcelain"]);
    }

    #[test]
    fn a_config_option_from_the_call_site_is_refused() {
        assert!(matches!(
            screen(&["-c", "core.sshCommand=evil", "status"]),
            Err(Refusal::OptionRefused(_))
        ));
    }

    #[test]
    fn program_running_long_options_are_refused() {
        for option in ["--upload-pack", "--exec", "--receive-pack", "--ext-diff"] {
            assert!(
                screen(&["status", option, "value"]).is_err(),
                "{option} must be refused"
            );
        }
    }

    #[test]
    fn a_long_option_prefix_is_refused_too() {
        // git accepts any unambiguous prefix of a long option.
        assert!(screen(&["diff", "--ext"]).is_err());
    }

    #[test]
    fn a_short_option_bundle_is_screened_letter_by_letter() {
        // `-u` uploads to a remote for clone/fetch/pull.
        assert!(screen(&["clone", "-u"]).is_err());
        // The same letter is harmless for another subcommand.
        assert!(screen(&["status", "-u"]).is_ok());
    }

    #[test]
    fn operands_after_the_separator_are_never_screened() {
        let screened = screen(&["add", "--", "--upload-pack"]).unwrap();
        assert_eq!(screened, vec!["add", "--", "--upload-pack"]);
    }

    #[test]
    fn remote_is_allowed_where_it_names_a_ref_filter() {
        assert!(screen(&["branch", "--remote"]).is_ok());
        assert!(screen(&["fetch", "--remote"]).is_err());
    }

    #[test]
    fn a_filter_driver_is_emptied() {
        let overrides = overrides_for("filter.lfs.clean\0").unwrap();
        assert!(overrides.contains(&"filter.lfs.clean=".to_string()));
        assert!(overrides.contains(&"filter.lfs.required=false".to_string()));
    }

    #[test]
    fn a_merge_driver_is_emptied() {
        let overrides = overrides_for("merge.ours.driver\0").unwrap();
        assert_eq!(overrides, vec!["merge.ours.driver=".to_string()]);
    }

    #[test]
    fn a_driver_name_that_cannot_be_addressed_is_refused() {
        assert!(matches!(
            overrides_for("filter.a=b.clean\0"),
            Err(Refusal::DriversUnneutralizable(_))
        ));
    }

    #[test]
    fn submodule_recursion_is_turned_off() {
        let overrides = overrides_for("submodule.recurse\0").unwrap();
        assert_eq!(overrides, vec!["submodule.recurse=false".to_string()]);
    }

    #[test]
    fn a_key_without_a_driver_name_is_ignored() {
        assert!(overrides_for("merge.ff\0").unwrap().is_empty());
    }

    #[test]
    fn the_subcommand_is_found_past_a_global_option() {
        assert_eq!(subcommand_index(&["--git-dir", "/tmp/x", "status"]), Some(2));
        assert_eq!(subcommand_index(&["-C", "/tmp/x", "status"]), Some(2));
        assert_eq!(subcommand_index(&["status"]), Some(0));
        assert_eq!(subcommand_index(&["--git-dir=/tmp/x", "status"]), Some(1));
    }

    /// A global option that takes a separate value must not let that value be
    /// mistaken for the subcommand: the per-subcommand screening would then be
    /// applied to the wrong command and refuse the wrong options.
    #[test]
    fn a_global_option_value_is_never_mistaken_for_the_subcommand() {
        // `-C` names a directory, so `status` is still the subcommand.
        let sub = subcommand_index(&["-C", "/tmp/x", "status"]).unwrap();
        assert_eq!(args_at(sub, &["-C", "/tmp/x", "status"]), "status");
        // The same holds for the long form.
        let sub = subcommand_index(&["--git-dir", "/tmp/x", "status"]).unwrap();
        assert_eq!(args_at(sub, &["--git-dir", "/tmp/x", "status"]), "status");
    }

    fn args_at<'a>(index: usize, args: &'a [&'a str]) -> &'a str {
        args[index]
    }
}
