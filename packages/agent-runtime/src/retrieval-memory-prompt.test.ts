import { describe, expect, it } from "vitest";
import { retrievalMemoryPrompt } from "./retrieval-memory-prompt.js";

describe("retrievalMemoryPrompt", () => {
  it("omits an empty retrieval result", () => {
    expect(retrievalMemoryPrompt(undefined)).toBeUndefined();
    expect(retrievalMemoryPrompt("  \n")).toBeUndefined();
  });

  it("keeps retrieval distinct from standing instructions", () => {
    const prompt = retrievalMemoryPrompt("- Deploys freeze on Fridays.");
    expect(prompt).toContain("# Retrieved memories");
    expect(prompt).toContain("matched this request");
    expect(prompt).toContain("user-provided context");
    expect(prompt).toContain("Deploys freeze on Fridays.");
  });
});
