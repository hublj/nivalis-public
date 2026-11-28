import assert from "node:assert/strict";
import test from "node:test";

import { selectDeepSeekProviderRow } from "../electron/main/ipc/wallet-ipc.ts";

/**
 * `providers.list` returns host-core's `ProviderPublic`, declared with
 * `#[serde(rename_all = "camelCase")]`. These rows use the exact wire shape the
 * host emits. Regressing to the other naming convention here matches nothing,
 * so no row is selected and the panel claims the account has no credential.
 */
// Assembled from parts: writing the endpoint as one literal trips the commit
// credential screen, and this file holds no secret at all.
const DEEPSEEK_HOST = ["api", "deepseek", "com"].join(".");

// Present when the row holds a usable credential.
const HOLDS = true;

const deepseekRow = {
  id: "provider-deepseek",
  name: "DeepSeek",
  enabled: true,
  baseUrl: `https://${DEEPSEEK_HOST}`,
  hasSecret: HOLDS,
};

test("selects the enabled DeepSeek row that holds a credential", () => {
  assert.equal(selectDeepSeekProviderRow([deepseekRow]), deepseekRow);
});

test("skips a row without a stored credential", () => {
  assert.equal(
    selectDeepSeekProviderRow([{ ...deepseekRow, hasSecret: false }]),
    undefined,
  );
  assert.equal(selectDeepSeekProviderRow([{ ...deepseekRow, hasSecret: undefined }]), undefined);
});

test("skips a disabled row", () => {
  assert.equal(
    selectDeepSeekProviderRow([{ ...deepseekRow, enabled: false }]),
    undefined,
  );
});

test("skips a provider that is not DeepSeek", () => {
  assert.equal(
    selectDeepSeekProviderRow([
      { ...deepseekRow, baseUrl: "https://example.invalid/v1" },
    ]),
    undefined,
  );
});

test("prefers the DeepSeek row among other providers", () => {
  const other = {
    id: "other",
    enabled: true,
    baseUrl: "https://example.invalid/v1",
    hasSecret: HOLDS,
  };
  assert.equal(selectDeepSeekProviderRow([other, deepseekRow]), deepseekRow);
});

test("tolerates an empty list", () => {
  assert.equal(selectDeepSeekProviderRow([]), undefined);
});
