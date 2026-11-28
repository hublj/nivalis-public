import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Host-executed built-ins are only visible to the model when the runtime
 * constructs them. The allowlist in AGENT_CORE_TOOL_NAMES controls ToolSearch
 * deferral, not existence, so a name added there alone still never reaches the
 * provider.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const source = readFileSync(
  join(root, "packages/agent-runtime/src/runtime.ts"),
  "utf8",
);

test("memory and indexed search tools are constructed for the agent", () => {
  const agentList =
    source.match(/const tools =\s*\n\s*agentLevel\s*\n\s*\? \[([\s\S]*?)\n\s*\]/)?.[1] ?? "";
  assert.ok(agentList, "the agent-level tool list must exist");
  for (const name of ["MemorySave", "MemorySearch", "FindFiles"]) {
    assert.match(agentList, new RegExp(`"${name}"`), `${name} must be built`);
  }
});

test("the built-in tools declare their own parameters, not the command fallback", () => {
  for (const [name, field] of [
    ["MemorySave", "content"],
    ["MemorySearch", "query"],
    ["FindFiles", "query"],
  ]) {
    const block = source.match(new RegExp(`${name}: \\{([\\s\\S]*?)\\n\\s*\\},`))?.[1] ?? "";
    assert.match(block, new RegExp(`${field}: Type\\.`), `${name} must declare ${field}`);
  }
});
