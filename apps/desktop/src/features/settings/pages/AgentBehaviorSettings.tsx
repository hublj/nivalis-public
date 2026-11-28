/**
 * Agent behavior destination (D684): what a new conversation starts with, and
 * what the agent is allowed to do while it runs.
 *
 * Session defaults and Execution replace the old Defaults card, which had
 * grown into the page's catch-all: it mixed these decisions with transcript
 * presentation and composer input, which are now the Conversation
 * destination.
 */
import type { AppSettings, GlobalPermissionMode } from "@xueer/shared";
import { useTranslation } from "react-i18next";
import { SegmentedControl, SettingsToggle } from "../../../components/ui";
import { SettingsMenuSelect } from "../../../components/settings/SettingsMenuSelect";
import { ComputerUseSettings } from "../computer-use/ComputerUseSettings";
import { CommandShellRow, SettingsCard, SettingsRow } from "../primitives";

export function AgentBehaviorSettings({
  settings,
  saveSettings,
}: {
  settings: AppSettings;
  saveSettings: (patch: Partial<AppSettings>) => Promise<void>;
}) {
  const { t } = useTranslation();
  return (
    <div className="settings-stack">
      <SettingsCard
        title={t("settings.sessionDefaults")}
        caption={t("settings.sessionDefaultsCaption")}
      >
        <SettingsRow title={t("settings.mode")} description={t("settings.modeDesc")}>
          <SegmentedControl
            value={settings.defaultMode ?? "agent"}
            onChange={(value) => void saveSettings({ defaultMode: value })}
            options={[
              { value: "agent", label: t("settings.modeAgent") },
              { value: "plan", label: t("settings.modePlan") },
              { value: "goal", label: t("settings.modeGoal") },
            ]}
            label={t("settings.mode")}
            role="group"
          />
        </SettingsRow>
        <SettingsRow
          title={t("settings.permissionMode")}
          description={t("settings.permissionModeDesc")}
        >
          <SettingsMenuSelect
            className="settings-permission-select"
            label={t("settings.permissionMode")}
            value={settings.defaultPermissionMode ?? "ask"}
            onChange={(mode) =>
              void saveSettings({
                defaultPermissionMode: mode as GlobalPermissionMode,
              })
            }
            options={[
              { id: "ask", label: t("settings.permissionModeAsk") },
              {
                id: "accept-edits",
                label: t("settings.permissionModeAcceptEdits"),
              },
              { id: "auto", label: t("settings.permissionModeAuto") },
            ]}
          />
        </SettingsRow>
        <CommandShellRow settings={settings} saveSettings={saveSettings} />
      </SettingsCard>

      <SettingsCard title={t("settings.execution")}>
        <SettingsRow title={t("settings.backgroundJobContinuation")} description={t("settings.backgroundJobContinuationDesc")}>
          <SettingsToggle
            checked={settings.backgroundJobContinuationEnabled === true}
            label={t("settings.backgroundJobContinuation")}
            onChange={() => void saveSettings({ backgroundJobContinuationEnabled: settings.backgroundJobContinuationEnabled !== true })}
          />
        </SettingsRow>
        <SettingsRow
          title={t("settings.infiniteProviderRetry")}
          description={t("settings.infiniteProviderRetryDesc")}
        >
          <SettingsToggle
            checked={settings.infiniteProviderRetry === true}
            label={t("settings.infiniteProviderRetry")}
            onChange={() => void saveSettings({ infiniteProviderRetry: settings.infiniteProviderRetry !== true })}
          />
        </SettingsRow>
        <SettingsRow
          title={t("settings.fileSearch")}
          description={t("settings.fileSearchDesc")}
        >
          <SettingsToggle
            checked={settings.fileSearchEnabled !== false}
            label={t("settings.fileSearch")}
            onChange={() => void saveSettings({ fileSearchEnabled: settings.fileSearchEnabled === false })}
          />
        </SettingsRow>
        <SettingsRow
          title={t("settings.scheduledTasks")}
          description={t("settings.scheduledTasksDesc")}
        >
          <SettingsToggle
            checked={settings.scheduledTasksEnabled !== false}
            label={t("settings.scheduledTasks")}
            onChange={() => void saveSettings({
              scheduledTasksEnabled: settings.scheduledTasksEnabled === false,
            })}
          />
        </SettingsRow>
      </SettingsCard>

      <SettingsCard
        title={t("settings.contextCompaction")}
        caption={t("settings.contextCompactionDesc")}
      >
        <SettingsRow
          title={t("settings.autoCompaction")}
          description={t("settings.autoCompactionDesc")}
        >
          <SettingsToggle
            checked={settings.contextCompaction?.enabled !== false}
            label={t("settings.autoCompaction")}
            onChange={() =>
              void saveSettings({
                contextCompaction: {
                  enabled: settings.contextCompaction?.enabled === false,
                  reserveTokens: settings.contextCompaction?.reserveTokens ?? 16384,
                  keepRecentTokens: settings.contextCompaction?.keepRecentTokens ?? 16000,
                  triggerRatio: settings.contextCompaction?.triggerRatio ?? 0.9,
                  retainedTurns: settings.contextCompaction?.retainedTurns ?? 3,
                },
              })
            }
          />
        </SettingsRow>
        <SettingsRow
          title={t("settings.compactionTriggerRatio")}
          description={t("settings.compactionTriggerRatioDesc")}
        >
          <SegmentedControl
            disabled={settings.contextCompaction?.enabled === false}
            value={
              settings.contextCompaction?.triggerRatio === 0.8
                ? "0.8"
                : settings.contextCompaction?.triggerRatio === 0.85
                  ? "0.85"
                  : "0.9"
            }
            label={t("settings.compactionTriggerRatio")}
            onChange={(value) =>
              void saveSettings({
                contextCompaction: {
                  enabled: settings.contextCompaction?.enabled !== false,
                  reserveTokens: settings.contextCompaction?.reserveTokens ?? 16384,
                  keepRecentTokens: settings.contextCompaction?.keepRecentTokens ?? 16000,
                  triggerRatio: Number(value),
                  retainedTurns: settings.contextCompaction?.retainedTurns ?? 3,
                },
              })
            }
            options={[
              { value: "0.8", label: t("settings.compactionRatio80") },
              { value: "0.85", label: t("settings.compactionRatio85") },
              { value: "0.9", label: t("settings.compactionRatio90") },
            ]}
            role="radiogroup"
          />
        </SettingsRow>
        <SettingsRow
          title={t("settings.compactionRetainedTurns")}
          description={t("settings.compactionRetainedTurnsDesc")}
        >
          <SegmentedControl
            disabled={settings.contextCompaction?.enabled === false}
            value={String(settings.contextCompaction?.retainedTurns ?? 3)}
            label={t("settings.compactionRetainedTurns")}
            onChange={(value) =>
              void saveSettings({
                contextCompaction: {
                  enabled: settings.contextCompaction?.enabled !== false,
                  reserveTokens: settings.contextCompaction?.reserveTokens ?? 16384,
                  keepRecentTokens: settings.contextCompaction?.keepRecentTokens ?? 16000,
                  triggerRatio: settings.contextCompaction?.triggerRatio ?? 0.9,
                  retainedTurns: Number(value),
                },
              })
            }
            options={[
              { value: "0", label: "0" },
              { value: "1", label: "1" },
              { value: "2", label: "2" },
              { value: "3", label: "3" },
            ]}
            role="radiogroup"
          />
        </SettingsRow>
      </SettingsCard>

      <ComputerUseSettings t={t} settings={settings} saveSettings={saveSettings} />
    </div>
  );
}
