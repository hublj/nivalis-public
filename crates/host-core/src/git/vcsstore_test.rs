//! Tests for version-control store detection.
//!
//! A store is not the work product: a change under one is bookkeeping, not a
//! user edit. These pin the exact, case-sensitive segment match so a file
//! named `.gitignore` is never mistaken for a store directory.

use super::{is_user_visible_change, is_vcs_store_dir, under_vcs_store, vcs_stores};

#[test]
fn store_table_keeps_its_probe_order() {
    let dirs: Vec<_> = vcs_stores().iter().map(|s| s.dir).collect();
    assert_eq!(dirs, vec![".jj", ".git", ".hg", ".svn"]);
}

#[test]
fn is_vcs_store_dir_is_case_sensitive() {
    assert!(is_vcs_store_dir(".git"));
    assert!(is_vcs_store_dir(".jj"));
    assert!(is_vcs_store_dir(".hg"));
    assert!(is_vcs_store_dir(".svn"));
    // Case-sensitive, consistent with the Go implementation.
    assert!(!is_vcs_store_dir(".GIT"));
    assert!(!is_vcs_store_dir(".Git"));
    assert!(!is_vcs_store_dir("git"));
}

#[test]
fn under_vcs_store_scans_every_segment() {
    assert!(under_vcs_store(".git"));
    assert!(under_vcs_store(".git/HEAD"));
    assert!(under_vcs_store("D:\\repo\\.git\\HEAD"));
    assert!(under_vcs_store("D:/repo/.git/HEAD"));
    assert!(under_vcs_store("./.git/config"));
    assert!(under_vcs_store("src/.jj/repo/store"));
    assert!(!under_vcs_store("src/main.rs"));
}

#[test]
fn under_vcs_store_ignores_empty_paths() {
    assert!(!under_vcs_store(""));
    assert!(!under_vcs_store("   "));
}

#[test]
fn under_vcs_store_does_not_match_unrelated_dot_dirs() {
    assert!(!under_vcs_store("C:\\Users\\me\\.xueer\\projects\\x"));
    // Exact segment match: `.gitignore` is a file, not a store directory.
    assert!(!under_vcs_store(".gitignore"));
    assert!(!under_vcs_store("src/.gitignore"));
}

#[test]
fn user_visible_change_is_the_inverse_of_store_detection() {
    assert!(!is_user_visible_change(".git/config"));
    assert!(!is_user_visible_change("D:\\repo\\.hg\\store"));
    assert!(is_user_visible_change("src/main.rs"));
}
