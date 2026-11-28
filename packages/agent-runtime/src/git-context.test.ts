import { describe, expect, it } from "vitest";
import { gitContextPrompt } from "./git-context.js";

describe("gitContextPrompt", () => {
  it("states the branch and the uncommitted count", () => {
    const prompt = gitContextPrompt({
      toplevel: "D:/work/app",
      branch: "main",
      dirtyCount: 3,
    });
    expect(prompt).toContain("branch `main`");
    expect(prompt).toContain("3 uncommitted changes");
    expect(prompt).toContain("D:/work/app");
  });

  it("omits the change count for a clean working tree", () => {
    const prompt = gitContextPrompt({ toplevel: "D:/work/app", branch: "main", dirtyCount: 0 });
    expect(prompt).toContain("branch `main`");
    expect(prompt).not.toContain("uncommitted");
  });

  it("uses the singular for exactly one change", () => {
    const prompt = gitContextPrompt({ branch: "main", dirtyCount: 1 });
    expect(prompt).toContain("1 uncommitted change in");
    expect(prompt).not.toContain("1 uncommitted changes");
  });

  it("reports a detached head instead of naming a branch", () => {
    const prompt = gitContextPrompt({ branch: null, detached: true, dirtyCount: 0 });
    expect(prompt).toContain("HEAD is detached");
    expect(prompt).not.toContain("branch `");
  });

  it("states plainly that a non-repository is not one", () => {
    const prompt = gitContextPrompt({ notGit: true });
    expect(prompt).toContain("not a git repository");
    expect(prompt).toContain("Do not run git commands");
  });

  it("returns no section when there is nothing worth saying", () => {
    expect(gitContextPrompt(undefined)).toBeUndefined();
    expect(gitContextPrompt(null)).toBeUndefined();
    expect(gitContextPrompt({ branch: null, dirtyCount: 0, detached: false })).toBeUndefined();
  });

  it("states facts and points at the git tools rather than issuing orders", () => {
    const prompt = gitContextPrompt({ branch: "main", dirtyCount: 2, toplevel: "D:/x" });
    expect(prompt).toContain("Use the git tools");
    expect(prompt).not.toContain("You must");
  });
});
