import { zhCNEntries } from "./changelog-zh-CN-1.6.js";
import { normalizeChangelogVersion, resolveChangelogLocale } from "./changelog-runtime.js";

export { normalizeChangelogVersion, resolveChangelogLocale } from "./changelog-runtime.js";

/**
 * In-app product changelog for Xueer releases.
 *
 * Chinese only: this is a personal build, so translating the release notes
 * into every UI locale bought nothing. Only the current release line is kept
 * in the shipped catalog; older versions live in Git history, and a new line
 * starts a new catalog file.
 */

export type ChangelogLocale = "zh-CN";

export type ChangelogEntry = {
  /** Semver without a leading `v`, matching apps/desktop package version. */
  version: string;
  /** Optional ISO date (YYYY-MM-DD) of the release. */
  date?: string;
  /** Short user-facing highlights; keep each line one idea. */
  highlights: string[];
};

/** Locale → newest-first product notes. */
export const CHANGELOG: Record<ChangelogLocale, readonly ChangelogEntry[]> = {
  "zh-CN": zhCNEntries,
};

export function getChangelogEntry(
  version: string | null | undefined,
  locale: ChangelogLocale = "zh-CN",
): ChangelogEntry | undefined {
  const key = normalizeChangelogVersion(version);
  if (!key) return undefined;
  const catalog = CHANGELOG[locale] ?? CHANGELOG["zh-CN"];
  return catalog.find((entry) => entry.version === key);
}

/**
 * Format highlights as plain multi-line text for UpdateState / compact UI.
 * Returns undefined when the version has no catalog entry or empty highlights.
 */
export function formatChangelogNotes(
  version: string | null | undefined,
  localeInput?: string | null,
): string | undefined {
  const locale = resolveChangelogLocale(localeInput);
  const entry = getChangelogEntry(version, locale);
  if (!entry?.highlights.length) return undefined;
  return entry.highlights.map((line) => `• ${line}`).join("\n");
}
