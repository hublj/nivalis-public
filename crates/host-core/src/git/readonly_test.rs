//! Unit coverage for the git read-only gate used by the Bash tool.

use super::is_read_only_git_call;

fn call(command: &str) -> bool {
    let fields: Vec<&str> = command.split_whitespace().collect();
    is_read_only_git_call(&fields)
}

#[test]
fn pure_readers_are_allowed() {
    // 纯只读：工作区状态查询。
    assert!(call("git status"), "git status");
    // 纯只读：提交历史查询，任意参数都不改变仓库。
    assert!(call("git log --oneline"), "git log --oneline");
    // 纯只读：比较工作区与提交，不带写选项。
    assert!(call("git diff HEAD"), "git diff HEAD");
    // 纯只读：解析对象 ID，不改变引用。
    assert!(call("git rev-parse HEAD"), "git rev-parse HEAD");
}

#[test]
fn single_key_config_reads_are_allowed() {
    // 只读：读取单个普通配置项。
    assert!(call("git config --get user.name"), "git config --get user.name");
    // 只读：读取单个远端 URL，仍然只有一个 key。
    assert!(
        call("git config --get-all remote.origin.url"),
        "git config --get-all remote.origin.url"
    );
    // 只读：作用范围选项不改变读取语义。
    assert!(
        call("git config --show-origin --get user.email"),
        "git config --show-origin --get user.email"
    );
}

#[test]
fn branch_listing_forms_are_allowed() {
    // 只读：`-l` 明确要求列出分支。
    assert!(call("git branch -l"), "git branch -l");
    // 只读：`--show-current` 只回显当前分支名。
    assert!(call("git branch --show-current"), "git branch --show-current");
    // 只读：带列出模式的过滤条件仍然不创建分支。
    assert!(
        call("git branch -a --contains abc123"),
        "git branch -a --contains abc123"
    );
    // 只读：排序选项属于列出形式。
    assert!(
        call("git branch --sort=-committerdate"),
        "git branch --sort=-committerdate"
    );
}

#[test]
fn remote_and_stash_reads_are_allowed() {
    // 只读：`git remote -v` 列出远端，且只允许这一个词。
    assert!(call("git remote -v"), "git remote -v");
    // 只读：`get-url` 只回显 URL。
    assert!(call("git remote get-url origin"), "git remote get-url origin");
    // 只读：列出储藏。
    assert!(call("git stash list"), "git stash list");
    // 只读：查看储藏，不带写出选项。
    assert!(call("git stash show"), "git stash show");
    // 只读：`show -n <remote>` 只探测远端。
    assert!(call("git remote show -n origin"), "git remote show -n origin");
}

#[test]
fn write_commands_are_rejected() {
    // 写操作：创建提交。
    assert!(!call("git commit"), "git commit");
    // 写操作：推送到远端。
    assert!(!call("git push"), "git push");
    // 写操作：暂存文件。
    assert!(!call("git add ."), "git add .");
    // 写操作：删除分支，`-d` 不在分支列出选项里。
    assert!(!call("git branch -d feature"), "git branch -d feature");
    // 写操作：只有位置参数且没有列出选项，按创建分支处理。
    assert!(!call("git branch newname"), "git branch newname");
    // 写操作：删除配置。
    assert!(!call("git config --unset user.name"), "git config --unset user.name");
    // 写操作：全量列出配置，会把用户级配置整份暴露给模型。
    assert!(!call("git config --global --list"), "git config --global --list");
    // 写操作：`drop` 会删除储藏。
    assert!(!call("git stash drop"), "git stash drop");
    // 写操作：`clear` 会清空储藏。
    assert!(!call("git stash clear"), "git stash clear");
    // 写操作：新增远端。
    assert!(!call("git remote add origin url"), "git remote add origin url");
    // 写操作：硬重置。
    assert!(!call("git reset --hard"), "git reset --hard");
    // 写操作：丢弃工作区改动。
    assert!(!call("git checkout ."), "git checkout .");
    // 写操作：清理未跟踪文件。
    assert!(!call("git clean -fd"), "git clean -fd");
    // 写操作：合并分支。
    assert!(!call("git merge x"), "git merge x");
    // 写操作：变基。
    assert!(!call("git rebase x"), "git rebase x");
}

#[test]
fn credential_reads_are_rejected() {
    // 凭据泄漏：读取 credential helper 会拿到明文口令。
    assert!(
        !call("git config --get credential.helper"),
        "git config --get credential.helper"
    );
    // 凭据泄漏：extraheader 常用来携带 bearer token。
    assert!(
        !call("git config --get http.extraheader"),
        "git config --get http.extraheader"
    );
    // 凭据泄漏：正则匹配会把所有含 token 的配置一次列出。
    assert!(
        !call("git config --get-regexp token"),
        "git config --get-regexp token"
    );
    // 凭据泄漏：大小写变体同样要拦。
    assert!(
        !call("git config --get GitHub.Token"),
        "git config --get GitHub.Token"
    );
    // 凭据泄漏：insteadOf 里可以内嵌带口令的 URL。
    assert!(
        !call("git config --get remote.origin.url.insteadOf"),
        "git config --get remote.origin.url.insteadOf"
    );
}

#[test]
fn boundary_cases_fail_closed() {
    // 边界：只有程序名，没有子命令。
    assert!(!call("git"), "git");
    // 边界：空输入。
    assert!(!is_read_only_git_call(&[]), "empty fields");
    // 边界：程序名大小写不敏感，只读子命令仍应放行。
    assert!(call("GIT status"), "GIT status");
    // 边界：`help` 不在只读前缀表里，按未知子命令拒绝。
    assert!(!call("git help"), "git help");
    // 边界：非 git 程序不在本闸门职责内。
    assert!(!call("hub status"), "hub status");
}

#[test]
fn every_read_only_prefix_is_covered() {
    // 前缀表来自 shellsafe.go 的 ReadOnlyPrefixes["git"]，逐项验证没有漏抄。
    for subcommand in [
        "log",
        "status",
        "diff",
        "show",
        "tag",
        "blame",
        "grep",
        "ls-files",
        "ls-tree",
        "rev-parse",
        "rev-list",
        "describe",
        "reflog",
        "shortlog",
        "whatchanged",
        "cherry",
        "cat-file",
        "for-each-ref",
        "name-rev",
        "merge-base",
    ] {
        assert!(call(&format!("git {subcommand}")), "git {subcommand}");
    }
}

#[test]
fn option_abbreviations_and_mixed_flags_are_classified() {
    // 写操作：合并的短选项不在允许列表里，原版也把它算作写形式。
    assert!(!call("git branch -av"), "git branch -av");
    // 写操作：合并短选项加位置参数同样不在允许列表里。
    assert!(!call("git branch -av name"), "git branch -av name");
    // 写操作：`--output` 可以缩写，stash 的写出不能放过。
    assert!(
        !call("git stash show --output=/tmp/x"),
        "git stash show --output=/tmp/x"
    );
    // 写操作：`--out` 是 `--output` 的合法缩写，同样拒绝。
    assert!(
        !call("git stash list --out=/tmp/x"),
        "git stash list --out=/tmp/x"
    );
    // 写操作：`--` 意味着后面的词是分支名，原版直接判为写形式。
    assert!(
        !call("git branch --list -- feat"),
        "git branch --list -- feat"
    );
    // 写操作：带值的列出选项紧跟位置参数时仍属于列出，不应误伤。
    assert!(
        call("git branch --merged main"),
        "git branch --merged main"
    );
}

#[cfg(test)]
mod hardening_tests {
    use super::is_read_only_git_call;

    /// `git tag v1.0` creates a tag. The Go reference table treated `tag` as a
    /// reader, which let a release name be made from a shell.
    #[test]
    fn a_tag_with_a_name_is_not_a_read() {
        assert!(!is_read_only_git_call(&["git", "tag", "v1.0"]));
        assert!(!is_read_only_git_call(&["git", "tag", "-a", "v1.0", "-m", "msg"]));
    }

    /// Listing tags is still allowed; the agent needs to see them.
    #[test]
    fn listing_tags_is_a_read() {
        assert!(is_read_only_git_call(&["git", "tag"]));
        assert!(is_read_only_git_call(&["git", "tag", "-l"]));
        assert!(is_read_only_git_call(&["git", "tag", "--list"]));
        assert!(is_read_only_git_call(&["git", "tag", "-n"]));
    }

    /// A reader that writes its output to a file is a writer. `git log
    /// --output=notes.txt` writes the log into the worktree.
    #[test]
    fn a_reader_that_writes_a_file_is_not_a_read() {
        assert!(!is_read_only_git_call(&["git", "log", "--output=notes.txt"]));
        assert!(!is_read_only_git_call(&["git", "log", "--output", "notes.txt"]));
        assert!(!is_read_only_git_call(&["git", "diff", "--output=patch.diff"]));
        assert!(!is_read_only_git_call(&["git", "diff", "-o", "patch.diff"]));
    }

    /// The same readers without a destination stay reads.
    #[test]
    fn a_reader_without_a_destination_is_a_read() {
        assert!(is_read_only_git_call(&["git", "log", "--oneline"]));
        assert!(is_read_only_git_call(&["git", "diff", "HEAD"]));
        assert!(is_read_only_git_call(&["git", "status", "--porcelain"]));
    }
}
