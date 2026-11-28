import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { describe, expect, it } from "vitest";
import { selectRetainedLastTurn } from "./compaction-tail.js";

function user(text: string): AgentMessage {
  return { role: "user", content: text, timestamp: 1 } as AgentMessage;
}

function assistant(text: string, toolCallId?: string): AgentMessage {
  const content = [
    { type: "text", text },
    ...(toolCallId
      ? [{ type: "toolCall", id: toolCallId, name: "Read", arguments: {} }]
      : []),
  ];
  return { role: "assistant", content, timestamp: 2 } as unknown as AgentMessage;
}

function toolResult(toolCallId: string, text: string): AgentMessage {
  return {
    role: "toolResult",
    toolCallId,
    content: [{ type: "text", text }],
    timestamp: 3,
  } as unknown as AgentMessage;
}

describe("selectRetainedLastTurn", () => {
  it("keeps the newest turn whole, starting at its user message", () => {
    const messages = [
      user("first task"),
      assistant("first answer"),
      user("write the parser"),
      assistant("reading the file", "call-1"),
      toolResult("call-1", "export function parse() {}"),
      assistant("the parser is written"),
    ];
    const kept = selectRetainedLastTurn(messages, 10_000);
    expect(kept).toHaveLength(4);
    expect(kept[0]).toEqual(messages[2]);
    expect(kept.at(-1)).toEqual(messages[5]);
  });

  it("drops a turn older than the last user message", () => {
    const messages = [
      user("old"),
      assistant("old answer"),
      user("new"),
      assistant("new answer"),
    ];
    const kept = selectRetainedLastTurn(messages, 10_000);
    expect(kept.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect(kept[0]).toEqual(messages[2]);
  });

  it("truncates instead of dropping when one message crosses the budget", () => {
    const long = "x".repeat(2_000);
    const messages = [user("task"), assistant(long)];
    const kept = selectRetainedLastTurn(messages, 64);
    expect(kept.length).toBeGreaterThan(0);
    expect(JSON.stringify(kept)).toContain("checkpoint truncated");
  });

  it("prunes a tool result whose call is not retained", () => {
    const messages = [
      user("task"),
      assistant("no call here"),
      toolResult("orphan", "unowned result"),
    ];
    const kept = selectRetainedLastTurn(messages, 10_000);
    expect(kept.map((message) => message.role)).toEqual(["user", "assistant"]);
  });

  it("keeps several turns when the setting asks for them", () => {
    const messages = [
      user("first"),
      assistant("first answer"),
      user("second"),
      assistant("second answer"),
      user("third"),
      assistant("third answer"),
    ];
    const kept = selectRetainedLastTurn(messages, 10_000, 2);
    expect(kept[0]).toEqual(messages[2]);
    expect(kept).toHaveLength(4);
  });

  it("keeps only the summary when the setting is zero", () => {
    const messages = [user("task"), assistant("answer")];
    expect(selectRetainedLastTurn(messages, 10_000, 0)).toEqual([]);
  });

  it("returns nothing when the history has no user message", () => {
    expect(
      selectRetainedLastTurn([assistant("orphan answer")], 10_000),
    ).toEqual([]);
  });
});
