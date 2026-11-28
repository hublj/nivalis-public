//! Retention for the old bytes turn rollback restores.
//!
//! Review keeps a diff row for every turn, but the bytes behind it matter only
//! while the turn is recent enough to restore. This module drops those bytes
//! outside the retained window and above the per-project cap. Review diffs,
//! context hunks and the visible transcript are never touched: only a later
//! rollback of an old turn stops being possible.

use super::*;
use crate::db::Database;
use std::collections::HashMap;
use std::time::SystemTime;

const DEFAULT_RETAINED_TURNS: i64 = 3;
const MAX_RETAINED_TURNS: i64 = 3;
const MAX_PROJECT_BACKUP_BYTES: u64 = 200 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct BackupSettings {
    pub enabled: bool,
    pub retained_turns: i64,
}

pub(crate) fn settings(db: &Database) -> BackupSettings {
    let stored = db.get_setting("app").ok().flatten();
    let section = stored
        .as_ref()
        .and_then(|value| value.get("rollbackFileBackups"));
    BackupSettings {
        enabled: section
            .and_then(|value| value.get("enabled"))
            .and_then(Value::as_bool)
            .unwrap_or(true),
        retained_turns: section
            .and_then(|value| value.get("retainedTurns"))
            .and_then(Value::as_i64)
            .unwrap_or(DEFAULT_RETAINED_TURNS)
            .clamp(1, MAX_RETAINED_TURNS),
    }
}

/// Apply the policy to one session after a turn finishes.
pub(crate) fn prune_session(db: &Database, session_id: &str) -> Result<()> {
    let dir = session_review_dir(db.data_dir(), session_id)?;
    let snapshots = snapshots_with_before(&dir);
    if snapshots.is_empty() {
        return Ok(());
    }
    let settings = settings(db);
    if !settings.enabled {
        for snapshot in &snapshots {
            remove_before(snapshot);
        }
        return Ok(());
    }
    let seqs = message_seqs(db, session_id)?;
    if let Some(cutoff) = cutoff_seq(&user_message_seqs(db, session_id)?, settings.retained_turns) {
        for snapshot in &snapshots {
            if seqs
                .get(&snapshot.message_id)
                .is_some_and(|seq| *seq < cutoff)
            {
                remove_before(snapshot);
            }
        }
    }
    prune_project_size(db, session_id)
}

/// Apply the policy to every session; used when the setting itself changes.
pub(crate) fn sweep_all(db: &Database) -> Result<()> {
    let entries = match fs::read_dir(db.data_dir().join(REVIEW_DIR)) {
        Ok(entries) => entries,
        Err(_) => return Ok(()),
    };
    for entry in entries.flatten() {
        if !entry.path().is_dir() {
            continue;
        }
        let session = entry.file_name().to_string_lossy().to_string();
        if !safe_component(&session) {
            continue;
        }
        if let Err(error) = prune_session(db, &session) {
            tracing::warn!(session = %session, %error, "rollback backup cleanup failed");
        }
    }
    Ok(())
}

struct BeforeSnapshot {
    before: PathBuf,
    message_id: String,
}

fn snapshots_with_before(dir: &Path) -> Vec<BeforeSnapshot> {
    let mut snapshots = Vec::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return snapshots;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        if entry.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        let Ok(bytes) = fs::read(metadata_path(&path)) else {
            continue;
        };
        let Ok(meta) = serde_json::from_slice::<SnapshotMeta>(&bytes) else {
            continue;
        };
        let before = before_path(&path);
        if !before.is_file() {
            continue;
        }
        snapshots.push(BeforeSnapshot {
            before,
            message_id: meta.message_id,
        });
    }
    snapshots
}

fn remove_before(snapshot: &BeforeSnapshot) {
    match fs::remove_file(&snapshot.before) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => tracing::warn!(
            path = %snapshot.before.display(),
            %error,
            "rollback backup could not be removed"
        ),
    }
}

/// The oldest retained round: snapshots before this sequence drop their bytes.
fn cutoff_seq(user_seqs: &[i64], retained_turns: i64) -> Option<i64> {
    let retained = retained_turns.clamp(1, MAX_RETAINED_TURNS) as usize;
    if user_seqs.len() <= retained {
        return None;
    }
    Some(user_seqs[user_seqs.len() - retained])
}

fn user_message_seqs(db: &Database, session_id: &str) -> Result<Vec<i64>> {
    let mut statement = db
        .conn()
        .prepare("SELECT seq FROM messages WHERE session_id=?1 AND role='user' ORDER BY seq")?;
    let rows = statement.query_map([session_id], |row| row.get::<_, i64>(0))?;
    Ok(rows.collect::<std::result::Result<Vec<_>, _>>()?)
}

fn message_seqs(db: &Database, session_id: &str) -> Result<HashMap<String, i64>> {
    let mut statement = db
        .conn()
        .prepare("SELECT id, seq FROM messages WHERE session_id=?1")?;
    let rows = statement.query_map([session_id], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
    })?;
    let mut seqs = HashMap::new();
    for row in rows {
        let (id, seq) = row?;
        seqs.insert(id, seq);
    }
    Ok(seqs)
}

fn project_path(db: &Database, session_id: &str) -> Option<String> {
    db.conn()
        .query_row(
            "SELECT p.path FROM sessions s JOIN projects p ON p.id = s.project_id WHERE s.id=?1",
            [session_id],
            |row| row.get(0),
        )
        .ok()
}

/// Keep one project's rollback backups under the disk cap, oldest first.
fn prune_project_size(db: &Database, session_id: &str) -> Result<()> {
    let Some(root) = project_path(db, session_id) else {
        return Ok(());
    };
    let mut statement = db.conn().prepare(
        "SELECT s.id FROM sessions s JOIN projects p ON p.id = s.project_id WHERE p.path=?1",
    )?;
    let rows = statement.query_map([&root], |row| row.get::<_, String>(0))?;
    let mut files: Vec<(SystemTime, u64, PathBuf)> = Vec::new();
    let mut total = 0_u64;
    for row in rows {
        let session = row?;
        if !safe_component(&session) {
            continue;
        }
        let dir = db.data_dir().join(REVIEW_DIR).join(&session);
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            if !entry.path().is_dir() {
                continue;
            }
            let before = before_path(&entry.path());
            let Ok(metadata) = fs::metadata(&before) else {
                continue;
            };
            if !metadata.is_file() {
                continue;
            }
            total = total.saturating_add(metadata.len());
            files.push((
                metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH),
                metadata.len(),
                before,
            ));
        }
    }
    if total <= MAX_PROJECT_BACKUP_BYTES {
        return Ok(());
    }
    files.sort_by_key(|entry| entry.0);
    for (_, bytes, path) in files {
        if total <= MAX_PROJECT_BACKUP_BYTES {
            break;
        }
        if fs::remove_file(&path).is_ok() {
            total = total.saturating_sub(bytes);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;

    fn write_snapshot(session: &Path, id: &str, message: &str) {
        let dir = session.join(id);
        fs::create_dir_all(&dir).unwrap();
        let meta = json!({
            "version": 1,
            "sessionId": "s",
            "messageId": message,
            "path": "src.txt",
            "operation": "edit",
            "beforeExists": true,
            "beforeHash": "hash",
            "afterExists": true,
            "afterHash": "hash",
            "reversible": true,
            "state": "active",
        });
        fs::write(dir.join("meta.json"), serde_json::to_vec(&meta).unwrap()).unwrap();
        fs::write(dir.join("before"), "old\n").unwrap();
    }

    #[test]
    fn keeps_the_requested_number_of_recent_rounds() {
        assert_eq!(cutoff_seq(&[1, 5, 9], 1), Some(9));
        assert_eq!(cutoff_seq(&[1, 5, 9], 2), Some(5));
        assert_eq!(cutoff_seq(&[1, 5, 9], 3), None);
        assert_eq!(cutoff_seq(&[], 3), None);
    }

    #[test]
    fn collects_only_snapshots_that_still_carry_old_bytes() {
        let session = tempdir().unwrap();
        write_snapshot(session.path(), "one", "m1");
        write_snapshot(session.path(), "two", "m2");
        fs::remove_file(session.path().join("two").join("before")).unwrap();
        let snapshots = snapshots_with_before(session.path());
        assert_eq!(snapshots.len(), 1);
        remove_before(&snapshots[0]);
        assert!(!session.path().join("one").join("before").exists());
        assert!(session.path().join("one").join("meta.json").exists());
    }
}
