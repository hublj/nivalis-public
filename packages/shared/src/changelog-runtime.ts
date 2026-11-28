import type { ChangelogLocale } from "./changelog.js";

/** Normalize `v0.2.7` / whitespace to the catalog key form. */
export function normalizeChangelogVersion(
  version: string | null | undefined,
): string {
  return String(version ?? "")
    .trim()
    .replace(/^v/i, "");
}

/**
 * The shipped catalog is Chinese only, whatever the UI locale is. The
 * signature still accepts an input locale so callers and persisted settings
 * need no change.
 */
export function resolveChangelogLocale(
  _input?: string | null,
): ChangelogLocale {
  return "zh-CN";
}
