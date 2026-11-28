import { describe, expect, it } from "vitest";
import { selectUnseenMemoryLines } from "./memory-injection.js";

const deployed = { id: "m1", line: "- 发布窗口: 每周五不要部署。" };
const preference = { id: "m2", line: "- 回复偏好: 用中文回答。" };

describe("selectUnseenMemoryLines", () => {
  it("keeps every line when the history is empty", () => {
    expect(selectUnseenMemoryLines([deployed, preference], "")).toEqual([
      deployed,
      preference,
    ]);
  });

  it("skips a line that is already visible in the transcript", () => {
    const history = `# Mounted memories\n\n${deployed.line}`;
    expect(selectUnseenMemoryLines([deployed, preference], history)).toEqual([
      preference,
    ]);
  });

  it("injects an updated memory even when the old version is in history", () => {
    const history = `- 回复偏好: 用英文回答。`;
    expect(selectUnseenMemoryLines([preference], history)).toEqual([preference]);
  });

  it("skips everything when both blocks are already present", () => {
    const history = `${deployed.line}\n${preference.line}`;
    expect(selectUnseenMemoryLines([deployed, preference], history)).toEqual([]);
  });
});
