import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  defaultModelChoiceId,
  parseDefaultModelChoiceId,
} from "../src/components/settings/default-model-choice-id.ts";
import {
  applyDelegationDefault,
  delegationDefaultPin,
} from "../electron/main/runtime/delegation-default.ts";

test("option ids round-trip the provider and the wire model", () => {
  const id = defaultModelChoiceId("provider-with-dashes", "vendor/model:v2");
  assert.deepEqual(parseDefaultModelChoiceId(id), {
    providerId: "provider-with-dashes",
    modelId: "vendor/model:v2",
  });
  assert.equal(parseDefaultModelChoiceId("no-separator"), null);
  assert.equal(parseDefaultModelChoiceId("provider-only\u0000"), null);
  assert.equal(parseDefaultModelChoiceId("\u0000model-only"), null);
});

test("a delegation default needs both halves of the stored pair", () => {
  assert.deepEqual(
    delegationDefaultPin({ subagentDefaultProviderId: "p1", subagentDefaultModelId: "m1" }),
    { providerId: "p1", modelId: "m1" },
  );
  assert.equal(delegationDefaultPin({ subagentDefaultProviderId: "p1" }), null);
  assert.equal(delegationDefaultPin({ subagentDefaultModelId: "m1" }), null);
  assert.equal(
    delegationDefaultPin({ subagentDefaultProviderId: "  ", subagentDefaultModelId: "m1" }),
    null,
  );
  assert.equal(
    delegationDefaultPin({ subagentDefaultProviderId: 42, subagentDefaultModelId: "m1" }),
    null,
  );
  assert.equal(delegationDefaultPin(null), null);
});

test("the delegation default fills unpinned definitions and keeps existing pins", () => {
  const pin = { providerId: "p1", modelId: "m1" };
  const definitions = [
    { name: "explorer", description: "d", tools: [], body: "b" },
    {
      name: "reviewer",
      description: "d",
      tools: [],
      body: "b",
      model: { providerId: "p2", modelId: "m2" },
    },
  ];
  const stamped = applyDelegationDefault(definitions, pin);
  assert.deepEqual(stamped[0].model, pin);
  assert.deepEqual(stamped[1].model, { providerId: "p2", modelId: "m2" });
  // The input list is never mutated.
  assert.equal(definitions[0].model, undefined);

  const untouched = applyDelegationDefault(definitions, null);
  assert.deepEqual(untouched, definitions);
  assert.notEqual(untouched, definitions);
});

test("the models page renders both default rows", () => {
  const page = readFileSync(
    new URL("../src/components/settings/ModelConfigPage.tsx", import.meta.url),
    "utf8",
  );
  assert.match(page, /settings\.defaultsTitle/);
  assert.match(page, /providerId: settings\.defaultProviderId/);
  assert.match(page, /providerId: settings\.subagentDefaultProviderId/);
  assert.match(page, /settings\.subagentDefaultModel/);
});

test("session launch stamps the delegation default and falls back when it cannot resolve", () => {
  const launch = readFileSync(
    new URL("../electron/main/runtime/session-launch.ts", import.meta.url),
    "utf8",
  );
  assert.match(launch, /applyDelegationDefault\(/);
  assert.match(launch, /subagentDefinitions = subagentCatalog\.definitions;/);
  assert.match(launch, /subagents: subagentDefinitions,/);
});
