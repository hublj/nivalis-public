//! `git.*` methods: decorative, read-only repository state for the composer.

use std::path::Path;
use std::sync::Arc;

use serde_json::{json, Value};
use tokio::sync::Mutex;

use super::{rpc_err, JsonRpcError};
use crate::git::badge::{badge_state, GitBadgeKind};
use crate::session_worktrees::git::GitRunner;
use crate::state::AppState;

fn str_param<'a>(params: &'a Value, name: &str) -> Result<&'a str, JsonRpcError> {
    params
        .get(name)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| rpc_err(1002, format!("{name} required"), "INVALID_PARAMS"))
}

pub(super) async fn handle(
    state: &Arc<Mutex<AppState>>,
    method: &str,
    params: Value,
) -> Result<Value, JsonRpcError> {
    match method {
        "git.badge" => {
            let project = str_param(&params, "projectPath")?;
            let path = Path::new(project);
            if !path.exists() {
                return Err(rpc_err(
                    1002,
                    "projectPath does not exist",
                    "INVALID_PARAMS",
                ));
            }

            // Mirror `worktree_rpc::ensure_local_project`'s lookup, but render
            // a `Remote` badge instead of refusing the call: a remote project
            // has no local checkout to probe.
            let remote = {
                let st = state.lock().await;
                st.db
                    .remote_workspace_for_path(project)
                    .map_err(|e| rpc_err(1002, e.to_string(), "INVALID_PARAMS"))?
            };
            let mut badge = badge_state(&GitRunner::default(), path).await;
            if remote.is_some() {
                badge.kind = GitBadgeKind::Remote;
            }
            serde_json::to_value(badge).map_err(|e| rpc_err(1000, e.to_string(), "INTERNAL"))
        }
        "git.history" => {
            let project = str_param(&params, "projectPath")?;
            let path = Path::new(project);
            if !path.exists() {
                return Err(rpc_err(
                    1002,
                    "projectPath does not exist",
                    "INVALID_PARAMS",
                ));
            }
            let limit = params
                .get("limit")
                .and_then(Value::as_u64)
                .unwrap_or(20)
                .clamp(1, 200);
            // The native git tool owns the command and its error wording; this
            // method only projects its JSON into the renderer-facing shape.
            let raw = crate::git::tools::git_log(
                &crate::git::executor::HardenedGit::new(),
                path,
                &json!({ "path": project, "limit": limit }),
            )
            .await
            .map_err(|e| rpc_err(1000, e, "INTERNAL"))?;
            let source = raw
                .get("entries")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let entries: Vec<Value> = source
                .iter()
                .map(|entry| {
                    let hash = entry.get("hash").and_then(Value::as_str).unwrap_or("");
                    json!({
                        "hash": hash,
                        "shortHash": hash.chars().take(7).collect::<String>(),
                        "author": entry.get("author").and_then(Value::as_str).unwrap_or(""),
                        "timestamp": entry.get("timestamp").and_then(Value::as_i64).unwrap_or(0),
                        "subject": entry.get("subject").and_then(Value::as_str).unwrap_or(""),
                    })
                })
                .collect();
            Ok(json!({ "entries": entries }))
        }
        _ => Err(rpc_err(
            -32601,
            format!("method not found: {method}"),
            "NOT_FOUND",
        )),
    }
}
