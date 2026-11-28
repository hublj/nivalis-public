import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { sessionAllows } from "../lib/remote-session-safety";
import { reviewFilePathLabel } from "../lib/review-history";
import {
  activeRollbackFiles,
  planLastTurnRollback,
} from "../lib/turn-rollback";
import { useSettingsPersistence } from "../features/settings/useSettingsPersistence";
import { useAppStore } from "../stores/app-store";
import { IconChevronDown, IconUndo2 } from "./icons";
import { Button, Checkbox, SegmentedControl, SettingsToggle } from "./ui";
import "../styles/turn-rollback.css";

/**
 * The session-wide undo for the most recent turn, docked with the composer.
 *
 * It never creates a session: rolling back is an in-place edit. The default is
 * conversation-only, so a normal chat pays nothing and no file is touched.
 * Restoring the turn's files is an explicit checkbox for work that needs it.
 */
export function TurnRollbackBar({ sessionId }: { sessionId: string }) {
  const { t } = useTranslation();
  const messages = useAppStore((state) => state.messages);
  const isRunning = useAppStore((state) => state.isRunning);
  const session = useAppStore((state) =>
    state.sessions.find((item) => item.id === sessionId),
  );
  const rollbackLastTurn = useAppStore((state) => state.rollbackLastTurn);
  const { settings, saveSettings } = useSettingsPersistence();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [includeFiles, setIncludeFiles] = useState(false);
  const backupEnabled = settings?.rollbackFileBackups?.enabled !== false;
  const retainedTurns = settings?.rollbackFileBackups?.retainedTurns ?? 3;

  const plan = useMemo(
    () => (isRunning ? null : planLastTurnRollback(messages)),
    [messages, isRunning],
  );
  const files = useMemo(
    () => (plan ? activeRollbackFiles(plan) : []),
    [plan],
  );
  const editable = sessionAllows(
    session ?? (sessionId.startsWith("remote:") ? { id: sessionId } : undefined),
    "canEditMessages",
  );
  const anchorId = plan?.userMessageId ?? null;
  // A different session, or a new turn in this one, is a new decision.
  useEffect(() => {
    setOpen(false);
    setIncludeFiles(false);
  }, [sessionId, anchorId]);
  // Backups off means there is nothing to restore, even if the box was ticked.
  useEffect(() => {
    if (!backupEnabled) setIncludeFiles(false);
  }, [backupEnabled]);
  if (!plan || isRunning || !editable) return null;

  const hasFiles = files.length > 0;
  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const done = await rollbackLastTurn(
        hasFiles && includeFiles && backupEnabled ? "both" : "conversation",
      );
      if (done) setOpen(false);
    } finally {
      setBusy(false);
    }
  };
  const updateBackups = (enabled: boolean, turns: number) => {
    void saveSettings({
      rollbackFileBackups: { enabled, retainedTurns: turns },
    });
  };

  return (
    <section
      className="turn-rollback"
      data-open={open || undefined}
      aria-label={t("chat.rollbackRegion")}
    >
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="turn-rollback-toggle"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <IconUndo2 size={13} aria-hidden />
        <span>{t("chat.rollback")}</span>
        <IconChevronDown size={12} aria-hidden />
      </Button>
      {open ? (
        <div className="turn-rollback-panel">
          <div className="turn-rollback-head">
            <strong>{t("chat.rollbackTitle")}</strong>
            <span>{t("chat.rollbackHint")}</span>
          </div>
          <div className="turn-rollback-backups">
            <div className="turn-rollback-backup-row">
              <span>{t("chat.rollbackBackupTitle")}</span>
              <SettingsToggle
                checked={backupEnabled}
                label={t("chat.rollbackBackupTitle")}
                onChange={() => updateBackups(!backupEnabled, retainedTurns)}
              />
            </div>
            <SegmentedControl
              disabled={!backupEnabled || busy}
              value={String(retainedTurns)}
              label={t("chat.rollbackBackupTurns")}
              onChange={(value) => updateBackups(true, Number(value))}
              options={[
                { value: "1", label: "1" },
                { value: "2", label: "2" },
                { value: "3", label: "3" },
              ]}
              role="radiogroup"
            />
          </div>
          {hasFiles ? (
            <>
              <div className="turn-rollback-files">
                <span>{t("chat.rollbackFilesCount", { count: files.length })}</span>
                <ul>
                  {files.slice(0, 5).map((file) => (
                    <li key={file.path} title={file.path}>
                      {reviewFilePathLabel(file.path)}
                    </li>
                  ))}
                  {files.length > 5 ? (
                    <li>
                      {t("chat.rollbackFilesMore", { count: files.length - 5 })}
                    </li>
                  ) : null}
                </ul>
              </div>
              {backupEnabled ? (
                <>
                  <Checkbox
                    checked={includeFiles}
                    disabled={busy}
                    onChange={(event) => setIncludeFiles(event.target.checked)}
                    label={t("chat.rollbackIncludeFiles")}
                  />
                  {!includeFiles ? (
                    <span className="turn-rollback-empty">
                      {t("chat.rollbackFilesStay")}
                    </span>
                  ) : null}
                </>
              ) : (
                <span className="turn-rollback-empty">
                  {t("chat.rollbackBackupOff")}
                </span>
              )}
            </>
          ) : (
            <span className="turn-rollback-empty">
              {t("chat.rollbackNoFiles")}
            </span>
          )}
          <div className="turn-rollback-actions">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              {t("chat.rollbackCancel")}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={busy}
              onClick={() => void confirm()}
            >
              {busy ? t("chat.rollbackWorking") : t("chat.rollbackConfirm")}
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
