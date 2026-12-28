import assert from "node:assert/strict";
import { test } from "node:test";
import { isOffline } from "./use-network.ts";

test("the device counts as offline only when the browser says onLine is false", () => {
  assert.equal(isOffline({ onLine: false }), true);
  for (const onLine of [true, undefined, null, 0, ""]) {
    assert.equal(isOffline({ onLine }), false, String(onLine));
  }
  assert.equal(isOffline({}), false);
});
