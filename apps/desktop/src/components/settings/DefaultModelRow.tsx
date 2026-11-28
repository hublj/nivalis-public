/**
 * One Settings row that shows and changes a stored default model.
 *
 * Two defaults share this row: the model new conversations start on, and the
 * model a delegation runs on when its definition pins none. Both are stored as
 * a provider id plus a wire model id, so both are edited with the same
 * searchable picker and the same "what is currently in force" line.
 *
 * The row states in plain words which service and model are in force — the
 * question this row exists to answer — instead of making the user open the
 * menu and read a check mark.
 */
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type {
  ImageGenerationBindings,
  ModelInfo,
  ProviderPublic,
} from "@xueer/shared";
import { SubagentModelPicker } from "./SubagentModelPicker";
import type { SubagentModelChoiceGroup } from "./subagent-models";
import {
  defaultModelChoiceGroups,
  flattenDefaultModelChoices,
} from "./default-model-choices";
import {
  defaultModelChoiceId,
  parseDefaultModelChoiceId,
} from "./default-model-choice-id";

export type DefaultModelValue = {
  providerId?: string;
  modelId?: string;
};

export function DefaultModelRow({
  title,
  hint,
  providers,
  imageGeneration,
  discovered,
  value,
  /** Offer "follow the session model", meaning the row stores nothing. */
  allowFollowSession = false,
  busy = false,
  onChange,
}: {
  title: string;
  hint?: string;
  providers: readonly ProviderPublic[];
  imageGeneration?: ImageGenerationBindings | null;
  discovered?: Record<string, readonly ModelInfo[] | undefined>;
  value: DefaultModelValue;
  allowFollowSession?: boolean;
  busy?: boolean;
  onChange: (next: { providerId: string; modelId: string } | null) => void;
}) {
  const { t } = useTranslation();
  const groups = useMemo(
    () => defaultModelChoiceGroups(providers, imageGeneration, discovered),
    [providers, imageGeneration, discovered],
  );
  const choices = useMemo(() => flattenDefaultModelChoices(groups), [groups]);
  const pickerGroups = useMemo<SubagentModelChoiceGroup[]>(
    () => groups.map((group) => ({
      providerId: group.providerId,
      providerName: group.providerName,
      choices: group.choices.map((choice) => ({
        value: choice.value,
        modelId: choice.modelId,
        providerId: group.providerId,
        providerName: group.providerName,
        vendorKey: "",
      })),
    })),
    [groups],
  );

  const providerId = value.providerId?.trim() ?? "";
  const modelId = value.modelId?.trim() ?? "";
  const configured = !!providerId && !!modelId;
  const currentId = configured ? defaultModelChoiceId(providerId, modelId) : "";
  const currentChoice = choices.find((choice) => choice.value === currentId);
  const providerName = providers.find((provider) => provider.id === providerId)?.name;
  const followSession = allowFollowSession && !configured;
  const emptyLabel = configured
    ? `${providerName ?? providerId} · ${modelId}`
    : undefined;

  return (
    <div className="settings-row model-default-row">
      <div className="settings-row-copy model-default-copy">
        <div className="settings-row-title model-default-label">{title}</div>
        <div className="settings-row-detail model-default-value">
          {currentChoice && providerName ? (
            <>
              <span className="model-default-provider">{providerName}</span>
              <span className="model-default-sep" aria-hidden>·</span>
              <span className="model-default-model font-mono">{modelId}</span>
            </>
          ) : configured ? (
            <span className="model-default-empty" role="status">
              {t("settings.defaultModelUnavailable", {
                provider: providerName ?? providerId,
                model: modelId,
              })}
            </span>
          ) : followSession ? (
            <span className="model-default-empty">
              {t("extensions.subagents.modelInherit")}
            </span>
          ) : (
            <span className="model-default-empty" role="status">
              {t("settings.defaultModelNone")}
            </span>
          )}
        </div>
        {hint ? <div className="settings-row-detail">{hint}</div> : null}
      </div>
      {choices.length > 0 ? (
        <SubagentModelPicker
          value={currentChoice ? currentId : ""}
          groups={pickerGroups}
          orphanPin={null}
          disabled={busy}
          emptyLabel={emptyLabel}
          label={title}
          allowInherit={allowFollowSession}
          onChange={(next) => {
            if (!next) {
              if (allowFollowSession) onChange(null);
              return;
            }
            const parsed = parseDefaultModelChoiceId(next);
            if (parsed) onChange(parsed);
          }}
        />
      ) : null}
    </div>
  );
}
