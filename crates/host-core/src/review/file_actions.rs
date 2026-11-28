//! Explicit user actions on persisted files in a review round.
use super::*;
use crate::db::Database;
use std::collections::HashSet;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FileRollbackOutcome {
    pub status: &'static str,
    pub changes: Vec<RollbackOutcome>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TurnRollbackOutcome {
    pub status: &'static str,
    pub changes: Vec<RollbackOutcome>,
}

/// Resolve only an exact native snapshot owned by this session. This is not a
/// general external-path resolver or a grant to read/write its parent directory.
pub(crate) fn file_target(
    db: &Database,
    session: &str,
    snapshot: &str,
    root: Option<&Path>,
) -> Result<Value> {
    let evidence = query::file_evidence(db, session, snapshot, root)?;
    if !evidence.iter().any(|change| change.snapshot_id == snapshot) {
        return Err(anyhow!("review snapshot is not in the session transcript"));
    }
    let meta = read_meta(db.data_dir(), session, snapshot)?;
    let path = Path::new(&meta.path);
    let expected = if path.is_absolute() {
        path.to_path_buf()
    } else {
        let captured = meta
            .root
            .as_deref()
            .ok_or_else(|| anyhow!("review execution root unavailable"))?;
        let captured = Path::new(captured);
        if path
            .components()
            .any(|component| !matches!(component, std::path::Component::Normal(_)))
        {
            return Err(anyhow!("invalid captured review path"));
        }
        captured.join(path)
    };
    let canonical = workspace::simple_canonicalize(&expected)?;
    // Capture already resolved symlinks. A later replacement must not redirect
    // an explicit click to a different file, even within an otherwise allowed root.
    if comparable(&canonical) != comparable(&expected)
        || !canonical.is_file()
        || crate::tools::ignore_rules::is_sensitive_path(&canonical)
    {
        return Err(anyhow!("review file changed location or is unavailable"));
    }
    Ok(serde_json::json!({"path": canonical.to_string_lossy()}))
}

fn comparable(path: &Path) -> String {
    let text = path.to_string_lossy().replace('\\', "/");
    #[cfg(windows)]
    {
        let text = if let Some(rest) = text.strip_prefix("//?/UNC/") {
            format!("//{rest}")
        } else {
            text.strip_prefix("//?/").unwrap_or(&text).to_owned()
        };
        text.to_lowercase()
    }
    #[cfg(not(windows))]
    {
        text
    }
}

/// One target write or removal that participates in an all-or-nothing commit.
struct RestoreStep {
    target: PathBuf,
    /// Bytes to restore; `None` removes a file the round created.
    content: Option<Vec<u8>>,
}

/// A fully validated restoration of one file, ready to commit.
struct FilePlan {
    step: RestoreStep,
    metas: Vec<(String, SnapshotMeta)>,
}

enum PlanOutcome {
    Ready(FilePlan),
    AlreadyRolledBack,
    Conflict,
    Unavailable,
}

pub(crate) fn rollback_file(
    db: &Database,
    session: &str,
    snapshot: &str,
    root: Option<&Path>,
) -> Result<FileRollbackOutcome> {
    let outcome = |status| FileRollbackOutcome {
        status,
        changes: Vec::new(),
    };
    let plan = match plan_file(db, session, snapshot, root)? {
        PlanOutcome::Ready(plan) => plan,
        PlanOutcome::AlreadyRolledBack => return Ok(outcome("alreadyRolledBack")),
        PlanOutcome::Conflict => return Ok(outcome("conflict")),
        PlanOutcome::Unavailable => return Ok(outcome("unavailable")),
    };
    let backup = backup_dir(db.data_dir(), session)?;
    let commit = commit_restores(&backup, &[&plan.step]);
    let _ = fs::remove_dir_all(&backup);
    commit?;
    let changes = mark_rolled_back(db, session, plan.metas)?;
    Ok(FileRollbackOutcome {
        status: "rolledBack",
        changes,
    })
}

/// Restore every file a turn changed, or none of them.
///
/// A conflict, an unavailable snapshot, or an I/O failure leaves every target
/// exactly as it was. Nothing is written until every file has passed the same
/// preflight the single-file rollback uses, and the pre-commit backup is what
/// undoes an applied write when a later one fails.
pub(crate) fn rollback_turn(
    db: &Database,
    session: &str,
    snapshots: &[String],
    root: Option<&Path>,
) -> Result<TurnRollbackOutcome> {
    let outcome = |status| TurnRollbackOutcome {
        status,
        changes: Vec::new(),
    };
    if snapshots.is_empty() || snapshots.len() > 1000 {
        return Ok(outcome("unavailable"));
    }
    let mut seen = HashSet::new();
    let mut plans = Vec::new();
    let mut already = false;
    for snapshot in snapshots {
        if !seen.insert(snapshot.as_str()) {
            continue;
        }
        match plan_file(db, session, snapshot, root)? {
            PlanOutcome::Ready(plan) => plans.push(plan),
            PlanOutcome::AlreadyRolledBack => already = true,
            PlanOutcome::Conflict => return Ok(outcome("conflict")),
            PlanOutcome::Unavailable => return Ok(outcome("unavailable")),
        }
    }
    if plans.is_empty() {
        return Ok(outcome(if already {
            "alreadyRolledBack"
        } else {
            "unavailable"
        }));
    }
    let mut targets = HashSet::new();
    for plan in &plans {
        if !targets.insert(comparable(&plan.step.target)) {
            return Ok(outcome("unavailable"));
        }
    }
    let steps: Vec<&RestoreStep> = plans.iter().map(|plan| &plan.step).collect();
    let backup = backup_dir(db.data_dir(), session)?;
    let commit = commit_restores(&backup, &steps);
    let _ = fs::remove_dir_all(&backup);
    commit?;
    let mut changes = Vec::new();
    for plan in plans {
        changes.extend(mark_rolled_back(db, session, plan.metas)?);
    }
    tracing::info!(
        session = %session,
        changes = changes.len(),
        "turn rollback committed every restored file"
    );
    Ok(TurnRollbackOutcome {
        status: "rolledBack",
        changes,
    })
}

fn backup_dir(data_dir: &Path, session: &str) -> Result<PathBuf> {
    Ok(session_review_dir(data_dir, session)?.join(format!(".rollback-{}", Uuid::new_v4())))
}

/// Validate one snapshot chain and prepare its restoration without writing.
///
/// Every rule the single-file rollback enforced before its write lives here:
/// ownership, reversibility, chain continuity, the expected post-tool content,
/// and a verified restoration source.
fn plan_file(
    db: &Database,
    session: &str,
    snapshot: &str,
    root: Option<&Path>,
) -> Result<PlanOutcome> {
    // The backup policy owns whether file restoration is available at all.
    if !retention::settings(db).enabled {
        return Ok(PlanOutcome::Unavailable);
    }
    let evidence = query::file_evidence(db, session, snapshot, root)?;
    if evidence.is_empty() || evidence.len() > 1000 {
        return Ok(PlanOutcome::Unavailable);
    }
    let active: Vec<_> = evidence
        .iter()
        .filter(|change| change.state != ReviewChangeState::RolledBack)
        .collect();
    if active.is_empty() {
        return Ok(PlanOutcome::AlreadyRolledBack);
    }
    if active.iter().any(|change| !change.reversible) {
        return Ok(PlanOutcome::Unavailable);
    }
    let Some(root) = root else {
        return Ok(PlanOutcome::Unavailable);
    };
    let canonical_root = root.canonicalize()?;
    let mut metas = Vec::new();
    for change in active {
        let meta = read_meta(db.data_dir(), session, &change.snapshot_id)?;
        if !meta.reversible
            || meta
                .root
                .as_deref()
                .is_some_and(|captured| Path::new(captured) != canonical_root)
            || meta.path != evidence[0].path
            || meta.root != evidence[0].root
        {
            return Ok(PlanOutcome::Unavailable);
        }
        metas.push((change.snapshot_id.clone(), meta));
    }
    for pair in metas.windows(2) {
        if pair[0].1.after_exists != pair[1].1.before_exists
            || pair[0].1.after_hash != pair[1].1.before_hash
        {
            return Ok(PlanOutcome::Conflict);
        }
    }
    let (Some((first_id, first)), Some((_, last))) = (metas.first(), metas.last()) else {
        return Ok(PlanOutcome::Unavailable);
    };
    let target = match workspace::resolve_in_workspace(root, &first.path) {
        Ok(target) => target,
        Err(_) => return Ok(PlanOutcome::Unavailable),
    };
    let current_exists = target.is_file();
    let current_hash = if current_exists {
        Some(hash_file(&target)?)
    } else {
        None
    };
    if current_exists != last.after_exists || current_hash != last.after_hash {
        return Ok(PlanOutcome::Conflict);
    }
    // Validate the restoration source before the single write.
    let content = if first.before_exists {
        let source = before_path(&snapshot_dir(db.data_dir(), session, first_id)?);
        if fs::metadata(&source)?.len() > MAX_SNAPSHOT_BYTES {
            return Ok(PlanOutcome::Unavailable);
        }
        let bytes = fs::read(source)?;
        if bytes.len() as u64 > MAX_SNAPSHOT_BYTES
            || Some(hex::encode(Sha256::digest(&bytes))) != first.before_hash
        {
            return Ok(PlanOutcome::Unavailable);
        }
        Some(bytes)
    } else {
        None
    };
    Ok(PlanOutcome::Ready(FilePlan {
        step: RestoreStep { target, content },
        metas,
    }))
}

fn mark_rolled_back(
    db: &Database,
    session: &str,
    metas: Vec<(String, SnapshotMeta)>,
) -> Result<Vec<RollbackOutcome>> {
    let mut changes = Vec::new();
    for (id, mut meta) in metas {
        meta.state = ReviewChangeState::RolledBack;
        write_meta(
            &metadata_path(&snapshot_dir(db.data_dir(), session, &id)?),
            &meta,
        )?;
        changes.push(RollbackOutcome {
            status: "rolledBack",
            snapshot_id: id,
            message_id: meta.message_id,
            path: meta.path,
        });
    }
    Ok(changes)
}

/// Apply every step, or leave every target untouched.
///
/// The current bytes of each target are copied beside the review records
/// first; a write that fails restores the targets already written and removes
/// any file this commit created, then reports the original error.
fn commit_restores(backup: &Path, steps: &[&RestoreStep]) -> Result<()> {
    if steps.is_empty() {
        return Ok(());
    }
    fs::create_dir_all(backup)
        .with_context(|| format!("create rollback backup {}", backup.display()))?;
    let mut existed = Vec::with_capacity(steps.len());
    for (index, step) in steps.iter().enumerate() {
        let present = step.target.is_file();
        if present {
            fs::copy(&step.target, backup.join(index.to_string())).with_context(|| {
                format!("back up {} before turn rollback", step.target.display())
            })?;
        }
        existed.push(present);
    }
    let mut applied: Vec<usize> = Vec::with_capacity(steps.len());
    for (index, step) in steps.iter().enumerate() {
        let result = apply_step(step);
        match result {
            Ok(()) => applied.push(index),
            Err(error) => {
                tracing::error!(
                    path = %step.target.display(),
                    %error,
                    "turn rollback write failed; restoring every applied target"
                );
                // The failing write may have truncated its own target, so it
                // is restored too before the earlier steps are unwound.
                restore_step(backup, step, existed[index], index);
                for applied_index in applied.iter().rev() {
                    restore_step(
                        backup,
                        steps[*applied_index],
                        existed[*applied_index],
                        *applied_index,
                    );
                }
                return Err(anyhow!(
                    "turn rollback failed while writing {}: {error}",
                    step.target.display()
                ));
            }
        }
    }
    Ok(())
}

fn apply_step(step: &RestoreStep) -> std::io::Result<()> {
    match &step.content {
        Some(bytes) => {
            if let Some(parent) = step.target.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::write(&step.target, bytes)
        }
        None => match fs::remove_file(&step.target) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error),
        },
    }
}

fn restore_step(backup: &Path, step: &RestoreStep, existed: bool, index: usize) {
    let result = if existed {
        fs::copy(backup.join(index.to_string()), &step.target).map(|_| ())
    } else {
        match fs::remove_file(&step.target) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error),
        }
    };
    if let Err(error) = result {
        tracing::error!(
            path = %step.target.display(),
            %error,
            "turn rollback could not restore a target from its temporary backup"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    fn step(target: &Path, content: Option<&str>) -> RestoreStep {
        RestoreStep {
            target: target.to_path_buf(),
            content: content.map(|text| text.as_bytes().to_vec()),
        }
    }

    fn commit(backup: &Path, steps: &[RestoreStep]) -> Result<()> {
        let refs: Vec<&RestoreStep> = steps.iter().collect();
        commit_restores(backup, &refs)
    }

    #[test]
    fn commits_every_target_together() {
        let backup = tempdir().unwrap();
        let workspace = tempdir().unwrap();
        let first = workspace.path().join("a.txt");
        let second = workspace.path().join("b.txt");
        let created = workspace.path().join("new.txt");
        fs::write(&first, "after a\n").unwrap();
        fs::write(&second, "after b\n").unwrap();
        fs::write(&created, "created\n").unwrap();
        let steps = [
            step(&first, Some("before a\n")),
            step(&second, Some("before b\n")),
            step(&created, None),
        ];
        commit(backup.path(), &steps).unwrap();
        assert_eq!(fs::read_to_string(&first).unwrap(), "before a\n");
        assert_eq!(fs::read_to_string(&second).unwrap(), "before b\n");
        assert!(!created.exists());
    }

    #[test]
    fn a_failed_write_restores_the_targets_already_written() {
        let backup = tempdir().unwrap();
        let workspace = tempdir().unwrap();
        let first = workspace.path().join("a.txt");
        fs::write(&first, "after a\n").unwrap();
        // This target's parent is a regular file, so creating the parent
        // directory fails before its own bytes can be written.
        let blocker = workspace.path().join("blocker");
        fs::write(&blocker, "not a directory\n").unwrap();
        let second = blocker.join("b.txt");
        let steps = [
            step(&first, Some("before a\n")),
            step(&second, Some("before b\n")),
        ];
        assert!(commit(backup.path(), &steps).is_err());
        assert_eq!(fs::read_to_string(&first).unwrap(), "after a\n");
        assert_eq!(fs::read_to_string(&blocker).unwrap(), "not a directory\n");
    }

    #[test]
    fn a_failed_creation_removes_the_file_it_had_already_created() {
        let backup = tempdir().unwrap();
        let workspace = tempdir().unwrap();
        let created = workspace.path().join("new.txt");
        let blocker = workspace.path().join("blocker");
        fs::write(&blocker, "not a directory\n").unwrap();
        let failing = blocker.join("c.txt");
        let steps = [
            step(&created, Some("created\n")),
            step(&failing, Some("never\n")),
        ];
        assert!(commit(backup.path(), &steps).is_err());
        assert!(!created.exists());
    }
}
