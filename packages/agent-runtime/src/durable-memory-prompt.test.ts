import { describe, expect, it } from "vitest";
import { durableMemoryPrompt } from "./durable-memory-prompt.js";

describe("durableMemoryPrompt", () => {
  it("omits blank memory and trims saved content", () => {
    expect(durableMemoryPrompt("  \n\t")).toBeUndefined();
    expect(durableMemoryPrompt("  Prefer pnpm.  ")).toContain("Prefer pnpm.");
  });

  it("marks memory as user-provided context", () => {
    const prompt = durableMemoryPrompt("- [Global] Prefer pnpm over npm.");
    expect(prompt).toContain("# Memory");
    expect(prompt).toContain("user-provided context");
    expect(prompt).toContain("[Global] Prefer pnpm over npm.");
  });
});
