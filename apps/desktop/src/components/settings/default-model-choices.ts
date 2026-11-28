/**
 * The model list both Settings default rows share.
 *
 * The chat default (`defaultProviderId`/`defaultModelId`) and the delegation
 * default (`subagentDefaultProviderId`/`subagentDefaultModelId`) are stored as
 * two independent values but must offer the same choices: every model of every
 * provider the app can actually run. Building the list once keeps the two rows
 * from drifting apart, and a single option id keeps "what is selected" a
 * lookup instead of a second comparison rule.
 */
import {
  type ImageGenerationBindings,
  type ModelInfo,
  type ProviderPublic,
} from "@xueer/shared";
import { defaultModelOptions, providerServesChatModels } from "./default-model";
import { defaultModelChoiceId } from "./default-model-choice-id";

export type DefaultModelChoice = {
  /** Stable picker id: `<providerId>\0<modelId>`. */
  value: string;
  providerId: string;
  modelId: string;
};

export type DefaultModelChoiceGroup = {
  providerId: string;
  providerName: string;
  choices: DefaultModelChoice[];
};

/**
 * Grouped, picker-ready choices.
 *
 * Providers are filtered with the same readiness rule the chat default has
 * always used — enabled, credentialed and serving at least one non-image
 * model — so a row can never offer a model the runtime would refuse to run.
 */
export function defaultModelChoiceGroups(
  providers: readonly ProviderPublic[],
  imageGeneration?: ImageGenerationBindings | null,
  discovered?: Record<string, readonly ModelInfo[] | undefined>,
): DefaultModelChoiceGroup[] {
  const ready = providers.filter((provider) =>
    providerServesChatModels(provider, imageGeneration, discovered),
  );
  const options = defaultModelOptions(ready, imageGeneration, discovered);
  const groups: DefaultModelChoiceGroup[] = [];
  for (const { provider, modelId } of options) {
    let group = groups.find((entry) => entry.providerId === provider.id);
    if (!group) {
      group = { providerId: provider.id, providerName: provider.name, choices: [] };
      groups.push(group);
    }
    group.choices.push({
      value: defaultModelChoiceId(provider.id, modelId),
      providerId: provider.id,
      modelId,
    });
  }
  return groups.filter((group) => group.choices.length > 0);
}

/** Flattened choices, in the order the picker lists them. */
export function flattenDefaultModelChoices(
  groups: readonly DefaultModelChoiceGroup[],
): DefaultModelChoice[] {
  return groups.flatMap((group) => group.choices);
}
