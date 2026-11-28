/**
 * Fast indexed file lookup for the agent.
 *
 * `Glob` walks the tree on every call, which is correct but pays the full
 * directory traversal each time. This module keeps one in-memory name index per
 * workspace root and refreshes it lazily, so repeated "where is that file?"
 * questions cost a scan of a vector instead of a scan of the disk.
 *
 * The index is process-local on purpose: it is a cache, not user data, and it
 * is rebuilt from the filesystem after a restart. Ignore rules, the sensitive
 * path denylist, and workspace boundaries all come from `tools::ignore_rules`,
 * so the index never surfaces a path a direct tool would refuse.
 */
use crate::tools::ignore_rules;
use crate::tools::{ToolsExecuteParams, ToolsExecuteResult};
use anyhow::{anyhow, Result};
use ignore::WalkBuilder;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const INDEX_TTL: Duration = Duration::from_secs(300);
const MAX_INDEXED_FILES: usize = 200_000;
const DEFAULT_LIMIT: usize = 30;
const MAX_LIMIT: usize = 200;

#[derive(Clone)]
struct IndexedFile {
    /// Workspace-relative path with forward slashes.
    path: String,
    name: String,
    name_lower: String,
    path_lower: String,
}

struct FileIndex {
    built_at: Instant,
    entries: Vec<IndexedFile>,
    truncated: bool,
}

static INDEXES: OnceLock<Mutex<HashMap<String, FileIndex>>> = OnceLock::new();

fn indexes() -> &'static Mutex<HashMap<String, FileIndex>> {
    INDEXES.get_or_init(|| Mutex::new(HashMap::new()))
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn build_index(root: &Path) -> FileIndex {
    let mut walker = WalkBuilder::new(root);
    walker.git_ignore(true);
    ignore_rules::configure_walker(&mut walker, root, false);
    let mut entries = Vec::new();
    let mut truncated = false;
    for result in walker.build() {
        let Ok(entry) = result else {
            continue;
        };
        if !entry.file_type().is_some_and(|kind| kind.is_file()) {
            continue;
        }
        let path = entry.path();
        if ignore_rules::is_sensitive_path(path) {
            continue;
        }
        let Some(name) = entry.file_name().to_str() else {
            continue;
        };
        let display = path
            .strip_prefix(root)
            .unwrap_or(path)
            .to_string_lossy()
            .replace('\\', "/");
        entries.push(IndexedFile {
            path: display.clone(),
            name: name.to_string(),
            name_lower: name.to_lowercase(),
            path_lower: display.to_lowercase(),
        });
        if entries.len() >= MAX_INDEXED_FILES {
            truncated = true;
            break;
        }
    }
    FileIndex {
        built_at: Instant::now(),
        entries,
        truncated,
    }
}

fn refresh_if_stale(root: &Path, force: bool) {
    let key = root.to_string_lossy().to_string();
    let stale = {
        let cache = lock(indexes());
        match cache.get(&key) {
            Some(index) => force || index.built_at.elapsed() >= INDEX_TTL,
            None => true,
        }
    };
    if !stale {
        return;
    }
    let index = build_index(root);
    lock(indexes()).insert(key, index);
}

/// Score one file against the query tokens. Name matches beat path matches, and
/// an exact name beats a prefix, which beats a substring.
fn score(file: &IndexedFile, tokens: &[String]) -> Option<i64> {
    let mut best = 0_i64;
    for token in tokens {
        let name_score = if file.name_lower == *token {
            100
        } else if file.name_lower.starts_with(token.as_str()) {
            80
        } else if file.name_lower.contains(token.as_str()) {
            60
        } else if file.path_lower.contains(token.as_str()) {
            30
        } else {
            return None;
        };
        best = best.max(name_score);
    }
    Some(best)
}

fn query_tokens(query: &str) -> Vec<String> {
    query
        .to_lowercase()
        .split(|character: char| {
            !character.is_alphanumeric() && character != '/' && character != '.' && character != '-'
        })
        .filter(|token| !token.is_empty())
        .map(str::to_string)
        .collect()
}

fn resolve_scoped_root(root: &Path, requested: Option<&str>) -> Result<PathBuf> {
    let Some(requested) = requested.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(root.to_path_buf());
    };
    let candidate = Path::new(requested);
    if candidate.components().any(|component| {
        matches!(
            component,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        )
    }) {
        return Err(anyhow!(
            "path must be a relative directory inside the workspace"
        ));
    }
    let joined = root.join(candidate);
    if !joined.is_dir() {
        return Err(anyhow!("path is not a directory inside the workspace"));
    }
    Ok(joined)
}

/// Run one `FindFiles` call against `root`.
pub(crate) fn execute(params: &ToolsExecuteParams, root: &Path) -> ToolsExecuteResult {
    let started = Instant::now();
    let args = &params.args;
    let query = args
        .get("query")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let limit = args
        .get("limit")
        .and_then(Value::as_u64)
        .map(|value| value as usize)
        .unwrap_or(DEFAULT_LIMIT)
        .clamp(1, MAX_LIMIT);
    let force = args.get("refresh").and_then(Value::as_bool) == Some(true);
    let requested_path = args.get("path").and_then(Value::as_str);

    let outcome: Result<Value> = (|| {
        if query.is_empty() {
            return Err(anyhow!("query required"));
        }
        let scoped_root = resolve_scoped_root(root, requested_path)?;
        let scoped = scoped_root != root;
        // A subdirectory query rebuilds from that subtree; the cached index is
        // keyed by the workspace so the common whole-workspace case stays hot.
        if scoped {
            refresh_if_stale(&scoped_root, force);
        } else {
            refresh_if_stale(root, force);
        }
        let key = scoped_root.to_string_lossy().to_string();
        let tokens = query_tokens(&query);
        let cache = lock(indexes());
        let Some(index) = cache.get(&key) else {
            return Err(anyhow!("file index unavailable"));
        };
        let mut matches: Vec<(i64, &IndexedFile)> = index
            .entries
            .iter()
            .filter_map(|file| score(file, &tokens).map(|score| (score, file)))
            .collect();
        matches.sort_by(|left, right| {
            right
                .0
                .cmp(&left.0)
                .then_with(|| left.1.path.cmp(&right.1.path))
        });
        let matched = matches.len();
        let entries: Vec<Value> = matches
            .into_iter()
            .take(limit)
            .map(|(score, file)| {
                json!({
                    "path": file.path.clone(),
                    "name": file.name.clone(),
                    "score": score
                })
            })
            .collect();
        Ok(json!({
            "entries": entries,
            "matched": matched,
            "indexed": index.entries.len(),
            "truncated": index.truncated,
            "subtree": scoped,
        }))
    })();

    let (ok, content, error_code) = match outcome {
        Ok(value) => (true, value, None),
        Err(error) => (
            false,
            json!({ "error": error.to_string() }),
            Some("FILE_SEARCH_FAILED".to_string()),
        ),
    };
    ToolsExecuteResult {
        tool_call_id: params.tool_call_id.clone(),
        ok,
        is_error: (!ok).then_some(true),
        content,
        duration_ms: started.elapsed().as_millis() as u64,
        denied: None,
        error_code,
        command_shell_id: None,
    }
}

/// Tool definition, appended to `tools.list` only while the feature is on.
pub(crate) fn definitions() -> Vec<Value> {
    vec![json!({
        "name": "FindFiles",
        "description": "Fast indexed lookup of files by name or path fragment inside the workspace. \
                        Use this before Glob or a shell `find`/`dir /s` when you are locating a file by name. \
                        Results are workspace-relative; matches in the file name rank above matches in the directory path. \
                        The index excludes ignored build/dependency trees and sensitive files, and refreshes itself every few minutes.",
        "risk": "low",
        "parameters": {
            "type": "object",
            "properties": {
                "query": { "type": "string", "description": "File name or path fragment; spaces mean all tokens must match" },
                "path": { "type": "string", "description": "Optional relative subdirectory to search instead of the whole workspace" },
                "limit": { "type": "integer", "description": format!("Max results (default {DEFAULT_LIMIT}, max {MAX_LIMIT})"), "minimum": 1 },
                "refresh": { "type": "boolean", "description": "Rebuild the index now instead of using the cached one" }
            },
            "required": ["query"]
        }
    })]
}

/// Whether the feature is enabled. Defaults to on; the settings switch turns
/// both the tool definition and its execution off.
pub(crate) fn enabled(st: &crate::state::AppState) -> Result<bool> {
    let settings = st.db.get_setting("app")?;
    Ok(settings
        .as_ref()
        .and_then(|settings| settings.get("fileSearchEnabled"))
        .and_then(Value::as_bool)
        .unwrap_or(true))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn fixture_root() -> PathBuf {
        let root = std::env::temp_dir().join(format!("xueer-index-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join("src")).unwrap();
        fs::create_dir_all(root.join("docs")).unwrap();
        fs::write(root.join("src/notes.txt"), b"x").unwrap();
        fs::write(root.join("docs/report-notes.md"), b"x").unwrap();
        fs::write(root.join("src/main.rs"), b"x").unwrap();
        root
    }

    #[test]
    fn index_ranks_file_names_above_path_matches() {
        let root = fixture_root();
        let index = build_index(&root);
        let tokens = query_tokens("notes");
        let mut hits: Vec<(i64, String)> = index
            .entries
            .iter()
            .filter_map(|file| score(file, &tokens).map(|value| (value, file.path.clone())))
            .collect();
        hits.sort_by(|left, right| right.0.cmp(&left.0).then_with(|| left.1.cmp(&right.1)));

        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].1, "src/notes.txt");
        assert!(hits[0].0 > hits[1].0);
    }

    #[test]
    fn scoped_paths_cannot_escape_the_workspace() {
        let root = fixture_root();
        assert!(resolve_scoped_root(&root, Some("../outside")).is_err());
        assert!(resolve_scoped_root(&root, Some("C:/Windows")).is_err());
        assert_eq!(
            resolve_scoped_root(&root, Some("src")).unwrap(),
            root.join("src")
        );
    }
}
