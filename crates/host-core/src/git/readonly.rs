//! Read-only classification for git calls that reach the host through a shell.
//!
//! The native Git tools are the supported way to change a repository. A shell
//! that can run `git config --get credential.helper` can read credentials the
//! model must never see, so the shell path needs a whitelist instead of trying
//! to enumerate every dangerous form a git subcommand can take.

// Listing subcommands have no write form at all. The set is a whitelist: a
// newly added subcommand stays blocked until somebody proves it only reads.
const READ_ONLY_PREFIXES: &[&str] = &[
    "log", "status", "diff", "show", "blame", "grep", "ls-files", "ls-tree", "rev-parse",
    "rev-list", "describe", "reflog", "shortlog", "whatchanged", "cherry", "cat-file",
    "for-each-ref", "name-rev", "merge-base",
];

// `git tag` creates a tag when it is given a name, so it is not a reader.
// Only the listing forms read. This is tighter than the Go reference, whose
// prefix table treated `tag` as a reader; a tag is a published name, and the
// agent has no business making one through a shell.
const TAG_FLAGS: &[(&str, bool)] = &[
    ("-l", false),
    ("--list", false),
    ("-n", false),
    ("--contains", true),
    ("--no-contains", true),
    ("--points-at", true),
    ("--merged", true),
    ("--no-merged", true),
];

// Options that send the result to a file instead of stdout. A command that
// only reads can still write when it is given one of these, so a reader with
// one of them is a writer.
const FILE_WRITING_OPTIONS: &[&str] = &["--output", "-o"];

// Only options that choose what a listing shows belong here. An absent option
// is a write form, which is why `git branch -d` and `git branch name` fail.
// `true` marks an option that swallows the following word.
const BRANCH_FLAGS: &[(&str, bool)] = &[
    ("-l", false),
    ("--list", false),
    ("-a", false),
    ("--all", false),
    ("-r", false),
    ("--remotes", false),
    ("-v", false),
    ("-vv", false),
    ("--verbose", false),
    ("--show-current", false),
    ("-i", false),
    ("--ignore-case", false),
    ("--no-color", false),
    ("--no-column", false),
    ("--no-abbrev", false),
    ("--contains", true),
    ("--no-contains", true),
    ("--merged", true),
    ("--no-merged", true),
    ("--points-at", true),
];

const BRANCH_VALUED_PREFIXES: &[&str] = &[
    "--sort=",
    "--format=",
    "--color=",
    "--column=",
    "--abbrev=",
    "--contains=",
    "--no-contains=",
    "--merged=",
    "--no-merged=",
    "--points-at=",
];

// A single key read is bounded; `--list`, `--get-regexp` and `--get-urlmatch`
// would dump the merged configuration, including user-level files, to the model.
const CONFIG_READS: &[&str] = &["--get", "--get-all"];

// These key fragments hold credentials or lead to them, so even a single-key
// read is refused. The comparison is case-insensitive on purpose.
const SECRET_KEYS: &[&str] = &[
    "credential",
    "extraheader",
    "token",
    "password",
    "insteadof",
    "signingkey",
    "secret",
];

// Options allowed next to a single-key config read. Naming a file or blob is
// deliberately absent. `true` marks an option that swallows the following word.
const CONFIG_FLAGS: &[(&str, bool)] = &[
    ("--local", false),
    ("--global", false),
    ("--system", false),
    ("--worktree", false),
    ("--show-origin", false),
    ("--show-scope", false),
    ("-z", false),
    ("--null", false),
    ("--includes", false),
    ("--no-includes", false),
    ("--bool", false),
    ("--int", false),
    ("--path", false),
    ("--bool-or-int", false),
    ("--expiry-date", false),
    ("--default", true),
    ("--type", true),
];

/// Decide whether a git invocation only reads.
///
/// `fields` are shell-split words without the program name stripped, so
/// `fields[0]` is `git`. Substitution and compound-command handling belongs to
/// the shell layer; this function only reasons about the words it is given.
pub fn is_read_only_git_call(fields: &[&str]) -> bool {
    if fields.len() < 2 || !fields[0].eq_ignore_ascii_case("git") {
        return false;
    }
    let sub = fields[1].to_ascii_lowercase();
    let args = &fields[2..];
    match sub.as_str() {
        "branch" => branch_lists(args),
        "remote" => remote_reads(args),
        "config" => config_reads_only(args),
        "stash" => stash_reads(args),
        "tag" => tag_lists(args),
        // Pure readers need no argument analysis; everything else fails closed.
        _ => READ_ONLY_PREFIXES.contains(&sub.as_str()) && writes_no_file(args),
    }
}

/// Whether the arguments send the command's output to a file.
///
/// `--output=<path>` and `--output <path>` both name a destination, and `-o`
/// is the short spelling for the same thing on the commands that have it.
fn writes_no_file(args: &[&str]) -> bool {
    !args.iter().any(|arg| {
        FILE_WRITING_OPTIONS.iter().any(|option| {
            *arg == *option || arg.starts_with(&format!("{option}="))
        })
    })
}

/// Whether the arguments only list tags.
///
/// `git tag` with no name lists, and so do the explicit listing options.
/// A name makes a tag, so a name is refused.
fn tag_lists(args: &[&str]) -> bool {
    let mut listing = false;
    let mut positional = 0usize;
    let mut i = 0;
    while i < args.len() {
        let arg = args[i];
        if arg == "--" {
            // What follows is a name pattern, but a pattern is still a pattern
            // only when a listing option was given; without one this is a
            // write.
            return listing;
        }
        if !arg.starts_with('-') {
            positional += 1;
            i += 1;
            continue;
        }
        if let Some((_, valued)) = TAG_FLAGS.iter().find(|(flag, _)| *flag == arg) {
            if arg == "-l" || arg == "--list" {
                listing = true;
            }
            if *valued && i + 1 < args.len() && !args[i + 1].starts_with('-') {
                i += 1;
            }
            i += 1;
            continue;
        }
        // An option that is not on the list may be a write form.
        return false;
    }
    listing || positional == 0
}

fn branch_lists(args: &[&str]) -> bool {
    let mut listing = false;
    let mut positional = 0usize;
    let mut i = 0;
    while i < args.len() {
        let arg = args[i];
        // An explicit end-of-options means the next word is a branch name.
        if arg == "--" {
            return false;
        }
        if !arg.starts_with('-') {
            positional += 1;
            i += 1;
            continue;
        }
        if let Some((_, valued)) = BRANCH_FLAGS.iter().find(|(name, _)| *name == arg) {
            if arg == "-l" || arg == "--list" {
                listing = true;
            }
            if *valued && i + 1 < args.len() && !args[i + 1].starts_with('-') {
                i += 1;
            }
            i += 1;
            continue;
        }
        if !BRANCH_VALUED_PREFIXES.iter().any(|prefix| arg.starts_with(prefix)) {
            return false;
        }
        i += 1;
    }
    // A bare pattern is a listing; a bare name without a listing flag is a create.
    positional == 0 || listing
}

fn remote_reads(args: &[&str]) -> bool {
    match args.first().copied() {
        None => true,
        Some("-v" | "--verbose") => args.len() == 1,
        Some("show") => {
            args.len() > 2 && args[1] == "-n" && operands_only(&args[2..], &[])
        }
        Some("get-url") => operands_only(&args[1..], &["--all", "--push"]),
        _ => false,
    }
}

fn operands_only(args: &[&str], flags: &[&str]) -> bool {
    args.iter()
        .all(|arg| !arg.starts_with('-') || flags.contains(arg))
}

fn config_reads_only(args: &[&str]) -> bool {
    // `git config get KEY` is the verb form of `--get KEY`.
    if args.first() == Some(&"get") {
        config_flags_only(&args[1..], false)
    } else {
        config_flags_only(args, true)
    }
}

fn config_flags_only(args: &[&str], needs_read: bool) -> bool {
    let mut read = !needs_read;
    let mut keys = 0usize;
    let mut i = 0;
    while i < args.len() {
        let arg = args[i];
        if CONFIG_READS.contains(&arg) {
            read = true;
            i += 1;
            continue;
        }
        if !arg.starts_with('-') {
            keys += 1;
            let lower = arg.to_lowercase();
            if SECRET_KEYS.iter().any(|secret| lower.contains(secret)) {
                return false;
            }
            i += 1;
            continue;
        }
        let (name, attached) = match arg.split_once('=') {
            Some((name, _)) => (name, true),
            None => (arg, false),
        };
        let Some((_, valued)) = CONFIG_FLAGS.iter().find(|(flag, _)| *flag == name) else {
            return false;
        };
        // A non-valued flag with `=value` is not the form git accepts.
        if !valued && attached {
            return false;
        }
        if *valued && !attached {
            i += 1;
        }
        i += 1;
    }
    read && keys == 1
}

fn stash_reads(args: &[&str]) -> bool {
    let Some(first) = args.first() else {
        return false;
    };
    (*first == "list" || *first == "show") && !has_long_opt(args, "--output", 5)
}

// `--output` has abbreviations; accepting one would let a `stash show` write a
// file. Stopping at `--` mirrors git's own option terminator.
fn has_long_opt(args: &[&str], canonical: &str, min_len: usize) -> bool {
    for arg in args {
        if *arg == "--" {
            return false;
        }
        let name = arg.split_once('=').map_or(*arg, |(name, _)| name);
        if name.starts_with("--") && name.len() >= min_len && canonical.starts_with(name) {
            return true;
        }
    }
    false
}

#[cfg(test)]
#[path = "readonly_test.rs"]
mod readonly_test;
