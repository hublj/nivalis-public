import { describe, expect, it } from "vitest";
import {
  CHANGELOG,
  formatChangelogNotes,
  getChangelogEntry,
  normalizeChangelogVersion,
  resolveChangelogLocale,
} from "./changelog.js";
import { loadChangelogCatalog } from "./changelog-loader.js";

describe("changelog catalog", () => {
  it("keeps only the current release line, newest first", () => {
    const versions = CHANGELOG["zh-CN"].map((entry) => entry.version);
    expect(versions[0]).toBe("1.6.6");
    expect(versions).toEqual(["1.6.6", "1.6.5", "1.6.4", "1.6.3", "1.6.2"]);
    for (const version of versions) expect(version).not.toMatch(/-/);
  });

  it("normalizes versions and resolves every locale to Chinese", () => {
    expect(normalizeChangelogVersion(" v1.2.1 ")).toBe("1.2.1");
    expect(resolveChangelogLocale("zh-CN")).toBe("zh-CN");
    expect(resolveChangelogLocale("zh-TW")).toBe("zh-CN");
    expect(resolveChangelogLocale("en-US")).toBe("zh-CN");
    expect(resolveChangelogLocale("fr-CA")).toBe("zh-CN");
    expect(resolveChangelogLocale()).toBe("zh-CN");
  });

  it("looks up and formats notes", () => {
    const entry = getChangelogEntry("v1.6.5");
    expect(entry?.version).toBe("1.6.5");
    const notes = formatChangelogNotes("1.6.5");
    expect(notes).toMatch(/^• /);
    expect(notes?.split("\n").length).toBe(
      getChangelogEntry("1.6.5")?.highlights.length,
    );
    expect(formatChangelogNotes("9.9.9")).toBeUndefined();
    // Older release lines live in Git history, not in the shipped catalog.
    expect(formatChangelogNotes("1.2.0")).toBeUndefined();
    expect(formatChangelogNotes("1.5.1-beta.1")).toBeUndefined();
  });

  it("loads and caches the single shipped catalog", async () => {
    const catalog = await loadChangelogCatalog("fr-CA");
    expect(catalog).toBe(CHANGELOG["zh-CN"]);
    expect(await loadChangelogCatalog("de")).toBe(catalog);
  });
});
