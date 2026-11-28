/**
 * Memory destination: the durable entries the agent carries across turns.
 *
 * Two tiers live here. Mounted entries are injected into every turn's system
 * prompt; unmounted entries stay dormant until the agent retrieves them by
 * keyword. The UI only chooses scope and payload — storage and canonical paths
 * stay in the host.
 */
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MemoryEntry } from "@xueer/shared";
import { api } from "../../../lib/api";
import { useAppStore } from "../../../stores/app-store";
import { Button, Input, SegmentedControl, SettingsToggle, Textarea, TooltipButton } from "../../../components/ui";
import { IconPlus, IconTrash } from "../../../components/icons";
import { SettingsCard, SettingsRow } from "../primitives";

type EditableScope = "global" | "project";

function formatLastHit(ts: number | undefined): string {
  if (!ts) return "";
  const now = Date.now();
  const delta = now - ts;
  if (delta < 60_000) return "刚刚";
  if (delta < 3_600_000) return `${Math.round(delta / 60_000)} 分钟前`;
  if (delta < 86_400_000) return `${Math.round(delta / 3_600_000)} 小时前`;
  if (delta < 604_800_000) return `${Math.round(delta / 86_400_000)} 天前`;
  return new Date(ts).toLocaleDateString();
}

export function MemorySettings() {
  const { t } = useTranslation();
  const showToast = useAppStore((state) => state.showToast);
  const projectPath = useAppStore((state) => state.workspace?.path ?? null);

  const [entries, setEntries] = useState<MemoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [keywords, setKeywords] = useState("");
  const [scope, setScope] = useState<EditableScope>("global");

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.listMemories({
        projectPath: projectPath ?? undefined,
        includeDisabled: true,
      });
      setEntries(result.entries);
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), { variant: "error" });
    } finally {
      setLoading(false);
    }
  }, [projectPath, showToast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!projectPath && scope === "project") setScope("global");
  }, [projectPath, scope]);

  const save = async () => {
    const trimmed = content.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      await api.saveMemory({
        title: title.trim(),
        content: trimmed,
        keywords: keywords.trim() || undefined,
        scope,
        ...(scope === "project" && projectPath ? { projectPath } : {}),
        source: "user",
      });
      setTitle("");
      setContent("");
      setKeywords("");
      await refresh();
      showToast(t("project.memorySaved"), { variant: "success" });
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), { variant: "error" });
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (entry: MemoryEntry) => {
    try {
      await api.setMemoryEnabled(entry.id, !entry.enabled);
      await refresh();
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), { variant: "error" });
    }
  };

  const remove = async (entry: MemoryEntry) => {
    try {
      await api.deleteMemory(entry.id);
      await refresh();
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), { variant: "error" });
    }
  };

  const scopeLabel = (value: MemoryEntry["scope"]) => {
    if (value === "global") return t("settings.memoryScopeGlobal");
    if (value === "session") return t("settings.memoryScopeSession");
    return t("settings.memoryScopeProject");
  };

  return (
    <div className="settings-stack">
      <SettingsCard title={t("settings.memory")} caption={t("settings.memorySubtitle")}>
        <SettingsRow title={t("project.memoryEntryTitle")}>
          <Input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={t("project.memoryEntryTitle")}
            maxLength={200}
          />
        </SettingsRow>
        <SettingsRow title={t("project.memoryEntryContent")}>
          <Textarea
            value={content}
            onChange={(event) => setContent(event.target.value)}
            placeholder={t("project.memoryEntryContent")}
            rows={3}
          />
        </SettingsRow>
        <SettingsRow
          title={t("project.memoryEntryKeywords")}
          description={t("project.memoryEntryKeywordsDescription")}
        >
          <Input
            value={keywords}
            onChange={(event) => setKeywords(event.target.value)}
            placeholder={t("project.memoryEntryKeywordsPlaceholder")}
            maxLength={200}
          />
        </SettingsRow>
        <SettingsRow
          title={t("settings.memory")}
          description={t("settings.memoryDescription")}
        >
          <SegmentedControl
            value={scope}
            label={t("settings.memory")}
            options={[
              { value: "global", label: t("settings.memoryScopeGlobal") },
              { value: "project", label: t("settings.memoryScopeProject") },
            ]}
            onChange={(value) => setScope(value as EditableScope)}
            disabled={!projectPath}
          />
        </SettingsRow>
        <SettingsRow title={t("project.memoryAdd")}>
          <Button
            variant="primary"
            disabled={saving || !content.trim() || (scope === "project" && !projectPath)}
            onClick={() => void save()}
          >
            <IconPlus size={14} aria-hidden />
            {saving ? t("project.memorySaving") : t("project.memorySave")}
          </Button>
        </SettingsRow>
      </SettingsCard>

      <SettingsCard
        title={t("project.memoryCount", { count: entries.length })}
        caption={t("settings.memoryMountedHint")}
      >
        {loading ? (
          <SettingsRow title={t("common.loading")}>
            <span />
          </SettingsRow>
        ) : entries.length === 0 ? (
          <SettingsRow title={t("project.memoryEmpty")}>
            <span />
          </SettingsRow>
        ) : (
          entries.map((entry) => (
            <SettingsRow
              key={entry.id}
              title={entry.title || scopeLabel(entry.scope)}
              detail={
                <span>
                  {scopeLabel(entry.scope)} ·{" "}
                  {entry.source === "agent"
                    ? t("settings.memorySourceAgent")
                    : t("settings.memorySourceUser")}
                  {entry.useCount > 0
                    ? ` · ${t("settings.memoryHits", { count: entry.useCount })}`
                    : ""}
                  {entry.lastUsedAt
                    ? ` · ${t("settings.memoryLastHit")} ${formatLastHit(entry.lastUsedAt)}`
                    : ""}
                  {entry.content ? ` · ${entry.content.slice(0, 80)}` : ""}
                </span>
              }
            >
              <>
                <SettingsToggle
                  checked={entry.enabled}
                  label={`${t("settings.memoryMount")} ${entry.title || scopeLabel(entry.scope)}`}
                  onChange={() => void toggle(entry)}
                />
                <TooltipButton
                  className="settings-icon-button"
                  tooltip={t("project.memoryRemove")}
                  onClick={() => void remove(entry)}
                >
                  <IconTrash size={14} aria-hidden />
                </TooltipButton>
              </>
            </SettingsRow>
          ))
        )}
      </SettingsCard>
    </div>
  );
}
