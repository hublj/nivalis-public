/**
 * The delegation default: which model a subagent runs on when its own
 * definition pins none.
 *
 * Before this setting existed an unpinned delegate simply inherited the session
 * model, and that is still the fallback: an absent, malformed or no-longer
 * resolvable pair must leave the launch exactly as it was. The host therefore
 * only stamps the pin onto definitions that carry none, and keeps the
 * stamped list only when the pin actually resolved to a runnable provider.
 */
import type { SubagentDefinition, SubagentModelPin } from "@xueer/shared";

type StoredDefaults = {
  subagentDefaultProviderId?: unknown;
  subagentDefaultModelId?: unknown;
};

function trimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** The stored pair as a pin, or null when either half is missing. */
export function delegationDefaultPin(
  settings: StoredDefaults | null | undefined,
): SubagentModelPin | null {
  const providerId = trimmedString(settings?.subagentDefaultProviderId);
  const modelId = trimmedString(settings?.subagentDefaultModelId);
  if (!providerId || !modelId) return null;
  return { providerId, modelId };
}

/**
 * A copy of `definitions` where an unpinned delegation takes the default.
 *
 * A definition with its own pin — or its own fallback list — keeps it: the
 * per-definition choice is more specific than an app-wide default.
 */
export function applyDelegationDefault(
  definitions: readonly SubagentDefinition[],
  pin: SubagentModelPin | null,
): SubagentDefinition[] {
  if (!pin) return [...definitions];
  return definitions.map((definition) =>
    definition.model ? definition : { ...definition, model: pin },
  );
}
