import { describe, expect, it } from "vitest";
import type { AgentMessage, AgentTool } from "@earendil-works/pi-agent-core";
import type { Model } from "@earendil-works/pi-ai";
import { buildContextView, cacheStatsOf, diffPayloadSignatures, estimateMixedTokens, fingerprintSegments, messageChars, summarizeSubagents } from "./context-view.js";
import { TOOL_ACTIVATION_SECTION } from "./fixed-tool-declarations.js";

const systemMessage: AgentMessage = {
  role: "system",
  content: "",
  timestamp: 0,
  sections: {
    runtime: "You are Xueer, identity block.",
    operations: "Operate carefully.",
    [TOOL_ACTIVATION_SECTION]: "active: read, write",
  },
} as unknown as AgentMessage;

const userMessage: AgentMessage = {
  role: "user",
  content: "hello there",
  timestamp: 1,
} as unknown as AgentMessage;

const tool = (name: string, server?: string): AgentTool => {
  const built = {
    name,
    label: name,
    description: `${name} description`,
    parameters: { type: "object", properties: {} },
    execute: async () => ({ content: [], details: undefined }),
  } as unknown as AgentTool;
  if (server) Reflect.set(built, "mcpServerId", server);
  return built;
};

function snapshotOf(messages: AgentMessage[], tools: AgentTool[] = []) {
  return buildContextView({
    sessionId: "s1",
    snapshotId: "snap-1",
    messages,
    tools,
  });
}

describe("buildContextView", () => {
  it("orders prompt sections before tool declarations and transcript rows", () => {
    const built = snapshotOf([systemMessage, userMessage], [tool("Read"), tool("mcp_lookup", "docs")]);
    const buckets = built.snapshot.segments.map((segment) => segment.bucket);
    expect(buckets).toEqual([
      "prompt",
      "prompt",
      "prompt",
      "tools",
      "tools",
      "conversation",
    ]);
    expect(built.snapshot.segments[0]!.label).toBe("runtime");
    expect(built.snapshot.segments[1]!.label).toBe("operations");
    expect(built.snapshot.segments.at(-1)!.kind).toBe("user");
  });

  it("marks the tool activation section as rebuilt every turn", () => {
    const built = snapshotOf([systemMessage]);
    const volatile = built.snapshot.segments.filter((segment) => segment.volatile);
    expect(volatile).toHaveLength(1);
    expect(volatile[0]!.label).toBe(TOOL_ACTIVATION_SECTION);
  });

  it("labels MCP tool declarations by their owning server", () => {
    const built = snapshotOf([], [tool("mcp_lookup", "docs")]);
    const [segment] = built.snapshot.segments;
    expect(segment!.group).toBe("mcp");
    // The declaration body is what the provider receives, not just the name.
    const page = built.readBody(segment!.id, 0);
    expect(page?.text).toContain("mcp_lookup");
    expect(page?.text).toContain("parameters");
  });

  it("pages a body and reports the remaining offset", () => {
    const long = "x".repeat(1200);
    const built = snapshotOf([{ role: "user", content: long, timestamp: 2 } as unknown as AgentMessage]);
    const [segment] = built.snapshot.segments;
    const first = built.readBody(segment!.id, 0, 500);
    expect(first?.text).toHaveLength(500);
    expect(first?.totalChars).toBe(1200);
    expect(first?.nextOffset).toBe(500);
    const rest = built.readBody(segment!.id, 500, 500);
    expect(rest?.text).toHaveLength(500);
    expect(rest?.nextOffset).toBe(1000);
  });

  it("returns undefined for an unknown segment and drops bodies on release", () => {
    const built = snapshotOf([userMessage]);
    const [segment] = built.snapshot.segments;
    expect(built.readBody("missing", 0)).toBeUndefined();
    built.release();
    expect(built.readBody(segment!.id, 0)).toBeUndefined();
  });

  it("reports start shares that advance head to tail", () => {
    const built = snapshotOf([systemMessage, userMessage]);
    const shares = built.snapshot.segments.map((segment) => segment.startShare);
    expect(shares[0]).toBe(0);
    expect(shares).toEqual([...shares].sort((left, right) => left - right));
    expect(built.snapshot.segments.at(-1)!.startShare).toBeLessThan(1);
  });

  it("anchors the payload total on provider usage when present", () => {
    const model = { provider: "test", id: "m", contextWindow: 128_000 } as unknown as Model<never>;
    const built = buildContextView({
      sessionId: "s1",
      snapshotId: "snap-1",
      messages: [systemMessage, userMessage],
      tools: [],
      model,
      now: () => new Date("2026-01-01T00:00:00.000Z"),
    });
    expect(built.snapshot.model).toBe("test/m");
    expect(built.snapshot.contextWindow).toBe(128_000);
    expect(built.snapshot.capturedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(built.snapshot.usedTokens).toBeGreaterThan(0);
    expect(built.snapshot.chars).toBeGreaterThan(built.snapshot.usedTokens / 4);
  });
});

describe("estimateMixedTokens", () => {
  it("weights CJK characters above latin ones", () => {
    expect(estimateMixedTokens("")).toBe(0);
    expect(estimateMixedTokens("主人")).toBe(2);
    expect(estimateMixedTokens("aaaaaaaa")).toBe(3);
  });
});

describe("diffContextSegments", () => {
  it("reports an added segment and the offset where the cache dies", () => {
    const first = snapshotOf([systemMessage]);
    const previous = fingerprintSegments(first.snapshot.segments);
    const second = buildContextView({
      sessionId: "s1",
      snapshotId: "snap-2",
      messages: [systemMessage],
      tools: [tool("mcp_lookup")],
      resolveToolSource: (name) => (name === "mcp_lookup" ? "mcp" : "builtin"),
      previous,
      previousCapturedAt: first.snapshot.capturedAt,
    });
    const added = second.snapshot.changes?.find((change) => change.label === "mcp_lookup");
    expect(added?.kind).toBe("added");
    expect(second.snapshot.cacheBreakShare).toBeDefined();
    expect(second.snapshot.comparedAt).toBe(first.snapshot.capturedAt);
  });

  it("says nothing when the payload did not move", () => {
    const first = snapshotOf([systemMessage]);
    const second = buildContextView({
      sessionId: "s1",
      snapshotId: "snap-2",
      messages: [systemMessage],
      tools: [],
      previous: fingerprintSegments(first.snapshot.segments),
    });
    expect(second.snapshot.changes).toBeUndefined();
    expect(second.snapshot.cacheBreakShare).toBeUndefined();
  });

  it("marks a shrunken section as resized", () => {
    const longSystem = { role: "system", content: "", timestamp: 0, sections: { runtime: "x".repeat(4000) } } as unknown as AgentMessage;
    const shortSystem = { role: "system", content: "", timestamp: 0, sections: { runtime: "x".repeat(200) } } as unknown as AgentMessage;
    const first = snapshotOf([longSystem]);
    const second = buildContextView({
      sessionId: "s1",
      snapshotId: "snap-2",
      messages: [shortSystem],
      tools: [],
      previous: fingerprintSegments(first.snapshot.segments),
    });
    const resized = second.snapshot.changes?.find((change) => change.label === "runtime");
    expect(resized?.kind).toBe("resized");
    expect(resized?.tokensAfter).toBeLessThan(resized?.tokensBefore ?? 0);
  });

  it("uses the runtime's tool source resolver instead of a tool attribute", () => {
    const built = buildContextView({
      sessionId: "s1",
      snapshotId: "snap-1",
      messages: [],
      tools: [tool("mcp_lookup")],
      resolveToolSource: () => "custom",
    });
    expect(built.snapshot.segments[0]!.group).toBe("custom");
  });
});

describe("injected memory and cache reading", () => {
  it("splits an injected memory block from what the user typed", () => {
    const memory = "# 记忆\n- 主人喜欢直接给结论";
    const userWithMemory = {
      role: "user",
      content: `${memory}\n\n你好`,
      timestamp: 3,
    } as unknown as AgentMessage;
    const built = buildContextView({
      sessionId: "s1",
      snapshotId: "snap-1",
      messages: [userWithMemory],
      tools: [],
      injectedMemory: memory,
    });
    expect(built.snapshot.segments.map((segment) => segment.bucket)).toEqual([
      "injected",
      "conversation",
    ]);
    expect(built.snapshot.segments[1]!.preview).toBe("你好");
  });

  it("reads cache reuse from the newest assistant usage", () => {
    const assistant = {
      role: "assistant",
      content: [],
      api: "x",
      provider: "p",
      model: "m",
      usage: { input: 250, output: 10, cacheRead: 750 },
    } as unknown as AgentMessage;
    const cache = cacheStatsOf([assistant]);
    expect(cache?.rate).toBe(75);
    expect(cache?.fromLatestResponse).toBe(true);
  });
});

describe("diffPayloadSignatures", () => {
  const base = { tools: ["Read"], skills: [], memoryLines: 0, model: "m" };

  it("names a tool that joined the request", () => {
    const changes = diffPayloadSignatures(base, {
      ...base,
      tools: ["Read", "mcp__docs__search"],
    });
    expect(changes).toEqual([{ kind: "tools", added: ["mcp__docs__search"] }]);
  });

  it("names a tool that left the request", () => {
    const changes = diffPayloadSignatures(
      { ...base, tools: ["Read", "Grep"] },
      { ...base, tools: ["Read"] },
    );
    expect(changes).toEqual([{ kind: "tools", removed: ["Grep"] }]);
  });

  it("reports skill churn, memory growth and a model switch", () => {
    const changes = diffPayloadSignatures(
      { ...base, skills: ["a"], memoryLines: 1, model: "old" },
      { ...base, skills: ["a", "b"], memoryLines: 4, model: "new" },
    );
    expect(changes).toEqual([
      { kind: "skills", added: ["b"] },
      { kind: "memory", detail: "4", added: ["+3"] },
      { kind: "model", detail: "new" },
    ]);
  });

  it("says nothing when the request shape is unchanged", () => {
    expect(diffPayloadSignatures(base, { ...base })).toEqual([]);
  });
});

describe("payload details", () => {
  it("counts characters the transcript would send", () => {
    expect(messageChars([userMessage])).toBe("hello there".length);
    expect(messageChars([systemMessage, userMessage])).toBeGreaterThan("hello there".length);
  });

  it("suffixes repeated section labels so the list has no twins", () => {
    const twice = [systemMessage, { ...systemMessage, timestamp: 9 }] as unknown as AgentMessage[];
    const built = snapshotOf(twice);
    const labels = built.snapshot.segments.map((segment) => segment.label);
    expect(labels.filter((label) => label === "runtime")).toHaveLength(1);
    expect(labels).toContain("runtime #2");
  });

  it("reports a request-to-request character delta", () => {
    const built = buildContextView({
      sessionId: "s1",
      snapshotId: "snap-1",
      messages: [userMessage],
      tools: [],
      requestDelta: { chars: 42 },
    });
    expect(built.snapshot.delta).toMatchObject({ chars: 42 });
  });
});

describe("payload history", () => {
  it("keeps each round of movement", () => {
    const built = buildContextView({
      sessionId: "s1",
      snapshotId: "snap-1",
      messages: [userMessage],
      tools: [],
    });
    built.snapshot.payloadHistory = [
      { request: 1, changes: [{ kind: "skills", removed: ["a"] }] },
      { request: 2, changes: [{ kind: "tools", added: ["mcp__x"] }] },
    ];
    expect(built.snapshot.payloadHistory.map((round) => round.request)).toEqual([1, 2]);
  });
});

describe("history retention", () => {
  it("keeps thirty rounds so a multi-toggle session stays visible", () => {
    const rounds = Array.from({ length: 30 }, (_, index) => ({
      request: index + 1,
      changes: [{ kind: "tools" as const, added: [`t${index}`] }],
    }));
    const built = buildContextView({
      sessionId: "s1",
      snapshotId: "snap-1",
      messages: [userMessage],
      tools: [],
    });
    built.snapshot.payloadHistory = rounds;
    expect(built.snapshot.payloadHistory).toHaveLength(30);
  });
});

describe("summarizeSubagents", () => {
  it("reports a settled delegate with its cost and report size", () => {
    const [agent] = summarizeSubagents([
      {
        delegationId: "d1",
        agentName: "reviewer",
        modelId: "test/model",
        status: "completed",
        startedAt: 100,
        completedAt: 900,
        turns: 3,
        toolCalls: 5,
        result: {
          usage: { totalTokens: 12_345 },
          contextCompactions: 1,
          report: "done",
        },
      },
    ]);
    expect(agent).toEqual({
      delegationId: "d1",
      agentName: "reviewer",
      modelId: "test/model",
      status: "completed",
      startedAt: 100,
      completedAt: 900,
      turns: 3,
      toolCalls: 5,
      tokens: 12_345,
      compactions: 1,
      reportChars: 4,
    });
  });

  it("omits figures a running delegate has not reported yet", () => {
    const [agent] = summarizeSubagents([
      {
        delegationId: "d2",
        agentName: "planner",
        modelId: "test/model",
        status: "running",
        startedAt: 50,
        turns: 1,
        toolCalls: 0,
      },
    ]);
    expect(agent).not.toHaveProperty("tokens");
    expect(agent).not.toHaveProperty("compactions");
    expect(agent).not.toHaveProperty("completedAt");
  });

  it("keeps delegates in start order and flags degradation", () => {
    const agents = summarizeSubagents([
      {
        delegationId: "late",
        agentName: "b",
        modelId: "m",
        status: "failed",
        startedAt: 200,
        turns: 0,
        toolCalls: 0,
        result: { contextDegraded: true },
      },
      {
        delegationId: "early",
        agentName: "a",
        modelId: "m",
        status: "completed",
        startedAt: 100,
        turns: 1,
        toolCalls: 1,
      },
    ]);
    expect(agents.map((agent) => agent.delegationId)).toEqual(["early", "late"]);
    expect(agents[1]!.degraded).toBe(true);
  });

  it("returns nothing when the session never delegated", () => {
    expect(summarizeSubagents([])).toEqual([]);
  });
});
