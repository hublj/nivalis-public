import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  autoCheckpoint,
  resetAutoCheckpointState,
  type AutoCheckpointOptions,
} from "./auto-checkpoint.js";

const okTool: AutoCheckpointOptions["callTool"] = async () => ({
  checkpoint: "abc123",
  ref: "refs/xueer/checkpoints/1700000000000-turn-0",
  label: "turn-0",
  hasChanges: true,
});

function options(overrides: Partial<AutoCheckpointOptions> = {}): AutoCheckpointOptions {
  return {
    callTool: vi.fn(okTool),
    workspacePath: "D:/work/app",
    turnIndex: 0,
    enabled: true,
    ...overrides,
  };
}

describe("autoCheckpoint", () => {
  beforeEach(() => resetAutoCheckpointState());

  it("does not call the tool when disabled", async () => {
    const callTool = vi.fn(okTool);
    const result = await autoCheckpoint(options({ callTool, enabled: false }));

    expect(result).toEqual({ created: false, reason: "未启用" });
    expect(callTool).not.toHaveBeenCalled();
  });

  it("does not call the tool without a workspace", async () => {
    const callTool = vi.fn(okTool);
    const result = await autoCheckpoint(options({ callTool, workspacePath: null }));

    expect(result).toEqual({ created: false, reason: "无工作区" });
    expect(callTool).not.toHaveBeenCalled();
  });

  it("calls GitCheckpoint with the path and turn label and parses the result", async () => {
    const callTool = vi.fn(okTool);
    const result = await autoCheckpoint(options({ callTool, workspacePath: "D:/work/app", turnIndex: 7 }));

    expect(callTool).toHaveBeenCalledTimes(1);
    expect(callTool).toHaveBeenCalledWith("GitCheckpoint", {
      path: "D:/work/app",
      label: "turn-7",
    });
    expect(result).toEqual({
      created: true,
      checkpoint: "abc123",
      ref: "refs/xueer/checkpoints/1700000000000-turn-0",
    });
  });

  it("swallows tool failures instead of throwing", async () => {
    const callTool = vi.fn(async () => {
      throw new Error("host offline");
    });
    const result = await autoCheckpoint(options({ callTool }));

    expect(result.created).toBe(false);
    expect(result.reason).toContain("host offline");
  });

  it("increments the label with the supplied turn index", async () => {
    const callTool = vi.fn(okTool);
    await autoCheckpoint(options({ callTool, turnIndex: 1 }));
    await autoCheckpoint(options({ callTool, turnIndex: 2 }));

    expect(callTool.mock.calls.map(([, args]) => args.label)).toEqual(["turn-1", "turn-2"]);
  });

  it("falls back to an internal counter that reset clears", async () => {
    const callTool = vi.fn(okTool);
    await autoCheckpoint(options({ callTool, turnIndex: Number.NaN }));
    await autoCheckpoint(options({ callTool, turnIndex: Number.NaN }));
    expect(callTool.mock.calls.map(([, args]) => args.label)).toEqual(["turn-0", "turn-1"]);

    resetAutoCheckpointState();
    await autoCheckpoint(options({ callTool, turnIndex: Number.NaN }));
    expect(callTool.mock.calls.at(-1)?.[1]?.label).toBe("turn-0");
  });

  it("reads the checkpoint out of a tools.execute envelope", async () => {
    const callTool = vi.fn(async () => ({
      ok: true,
      content: JSON.stringify({ checkpoint: "env-hash", ref: "refs/xueer/checkpoints/1-turn-3" }),
    }));
    const result = await autoCheckpoint(options({ callTool, turnIndex: 3 }));

    expect(result).toEqual({
      created: true,
      checkpoint: "env-hash",
      ref: "refs/xueer/checkpoints/1-turn-3",
    });
  });

  it("reports a rejected envelope without throwing", async () => {
    const callTool = vi.fn(async () => ({ ok: false, content: "permission denied" }));
    const result = await autoCheckpoint(options({ callTool }));

    expect(result).toEqual({ created: false, reason: "permission denied" });
  });
});
