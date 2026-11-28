import assert from "node:assert/strict";
import test from "node:test";
import {
  activeRollbackFiles,
  needsWorkspaceNote,
  planLastTurnRollback,
  rollbackAnchorId,
} from "../src/lib/turn-rollback.ts";

const baseReview = {
  version: 1,
  snapshotId: "snapshot-1",
  messageId: "tool-1",
  path: "src/a.ts",
  operation: "edit",
  status: "modified",
  state: "active",
  additions: 4,
  deletions: 1,
  hunks: [],
  reversible: true,
};

function user(id) {
  return {
    id,
    role: "user",
    content: "do the thing",
    createdAt: new Date().toISOString(),
  };
}

function assistant(id) {
  return {
    id,
    role: "assistant",
    content: "done",
    createdAt: new Date().toISOString(),
  };
}

function tool(id, overrides = {}) {
  return {
    id,
    role: "tool",
    content: "",
    createdAt: new Date().toISOString(),
    toolName: "Edit",
    toolStatus: "success",
    toolArgs: { path: "src/a.ts" },
    toolResult: {
      details: {
        root: "workspace",
        review: {
          ...baseReview,
          snapshotId: `snapshot-${id}`,
          messageId: id,
          ...overrides,
        },
      },
    },
  };
}

test("a session with no human turn has nothing to roll back", () => {
  assert.equal(planLastTurnRollback([]), null);
  assert.equal(planLastTurnRollback([assistant("a1")]), null);
});

test("a relayed session message does not open a rollback turn", () => {
  const relayed = { ...user("relay"), sessionMessage: { kind: "agent" } };
  assert.equal(planLastTurnRollback([relayed, assistant("a1")]), null);
});

test("the plan covers only the most recent turn", () => {
  const plan = planLastTurnRollback([
    user("u0"),
    tool("old", { path: "src/old.ts" }),
    user("u1"),
    assistant("a1"),
    tool("t1"),
    tool("t2", { path: "src/b.ts", status: "added", operation: "write" }),
  ]);
  assert.equal(plan?.userMessageId, "u1");
  assert.deepEqual(
    plan?.files.map((file) => file.path),
    ["src/a.ts", "src/b.ts"],
  );
});

test("repeated edits of one file keep chronological anchors and owners", () => {
  const plan = planLastTurnRollback([
    user("u1"),
    tool("t1"),
    tool("t2", { additions: 2, deletions: 3 }),
  ]);
  const file = plan?.files[0];
  assert.deepEqual(file?.snapshotIds, ["snapshot-t1", "snapshot-t2"]);
  assert.deepEqual(file?.messageIds, ["t1", "t2"]);
  assert.equal(file?.additions, 6);
  assert.equal(file?.deletions, 4);
  assert.equal(rollbackAnchorId(file), "snapshot-t2");
});

test("rolled-back changes stay visible but are not restored again", () => {
  const plan = planLastTurnRollback([
    user("u1"),
    tool("t1", { state: "rolledBack" }),
    tool("t2", { path: "src/b.ts" }),
  ]);
  assert.deepEqual(
    activeRollbackFiles(plan).map((file) => file.path),
    ["src/b.ts"],
  );
});

test("a file created and then deleted in the same turn reports as deleted", () => {
  const plan = planLastTurnRollback([
    user("u1"),
    tool("t1", { status: "added", operation: "write" }),
    tool("t2", { status: "deleted", operation: "delete", additions: 0 }),
  ]);
  assert.equal(plan?.files[0].status, "deleted");
});

test("a file created and then edited in the same turn reports as added", () => {
  const plan = planLastTurnRollback([
    user("u1"),
    tool("t1", { status: "added", operation: "write" }),
    tool("t2", { status: "modified" }),
  ]);
  assert.equal(plan?.files[0].status, "added");
});

test("only a conversation-only rollback with file changes needs a state note", () => {
  const plan = planLastTurnRollback([user("u1"), tool("t1")]);
  const files = activeRollbackFiles(plan);
  assert.equal(files.length, 1);
  assert.equal(needsWorkspaceNote("conversation", files), true);
  assert.equal(needsWorkspaceNote("both", files), false);
  assert.equal(needsWorkspaceNote("files", files), false);
  assert.equal(needsWorkspaceNote("conversation", []), false);
});
