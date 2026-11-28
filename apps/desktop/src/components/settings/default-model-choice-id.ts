/**
 * The option id both Settings default rows use.
 *
 * A picker needs one string per option; a stored default is a provider id plus
 * a wire model id. Encoding the pair keeps the two rows on one comparison rule
 * instead of comparing provider and model separately everywhere.
 */
const SEPARATOR = "\u0000";

export function defaultModelChoiceId(providerId: string, modelId: string): string {
  return `${providerId}${SEPARATOR}${modelId}`;
}

export function parseDefaultModelChoiceId(
  value: string,
): { providerId: string; modelId: string } | null {
  const index = value.indexOf(SEPARATOR);
  if (index <= 0 || index === value.length - 1) return null;
  return {
    providerId: value.slice(0, index),
    modelId: value.slice(index + 1),
  };
}
