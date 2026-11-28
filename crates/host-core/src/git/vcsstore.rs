//! Version-control store detection.
//!
//! A store is not the work product — `git status` alone rewrites the index —
//! so nothing downstream may read a change under one as evidence the tree was
//! touched. Change trees must filter these paths before showing anything.

/// A version control and the directory it keeps its store in.
pub struct VcsStore {
    pub dir: &'static str,
    pub name: &'static str,
}

/// Probe order matters: a jj repo colocated with git keeps both stores, and
/// the one a plain git checkout does not have is the one the user drives.
const VCS_STORES: &[VcsStore] = &[
    VcsStore { dir: ".jj", name: "jj" },
    VcsStore { dir: ".git", name: "git" },
    VcsStore { dir: ".hg", name: "hg" },
    VcsStore { dir: ".svn", name: "svn" },
];

/// The known stores, in probe order. Callers that must name a workspace's
/// version control read this table instead of testing for `.git`.
pub fn vcs_stores() -> &'static [VcsStore] {
    VCS_STORES
}

/// Whether a single path element names a VCS store.
///
/// Case-sensitive, exact match, consistent with the Go implementation.
pub fn is_vcs_store_dir(name: &str) -> bool {
    VCS_STORES.iter().any(|s| s.dir == name)
}

/// Whether `path` is a VCS store or lies inside one.
///
/// Separators are normalized before scanning so a Windows drive path and a
/// leading `./` cannot hide the store element. A whitespace-only path is not
/// a change at all.
pub fn under_vcs_store(path: &str) -> bool {
    if path.trim().is_empty() {
        return false;
    }
    path.replace('\\', "/")
        .split('/')
        .any(is_vcs_store_dir)
}

/// Whether a path reported by git should be shown to the user as a change.
pub fn is_user_visible_change(path: &str) -> bool {
    !under_vcs_store(path)
}

#[cfg(test)]
#[path = "vcsstore_test.rs"]
mod vcsstore_test;
