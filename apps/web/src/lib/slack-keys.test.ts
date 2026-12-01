import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeBase64url } from "./base64url.ts";
import { E2E_TARGET_KEY, SLACK_TARGET_KEYS, trustedKeys } from "./slack-keys.ts";

test("a build without FIDANT_E2E_SLACK_KEY=1 trusts exactly the committed keys", () => {
  for (const env of [
    {},
    { FIDANT_E2E_SLACK_KEY: "0" },
    { FIDANT_E2E_SLACK_KEY: "" },
    { CI: "1" },
  ]) {
    assert.deepEqual(trustedKeys(env), SLACK_TARGET_KEYS, JSON.stringify(env));
  }
  assert.deepEqual(trustedKeys({ FIDANT_E2E_SLACK_KEY: "1" }), [
    ...SLACK_TARGET_KEYS,
    E2E_TARGET_KEY,
  ]);
});

test("the committed keys are distinct 32-byte keys, and the test key is not one of them", () => {
  assert.ok(!SLACK_TARGET_KEYS.includes(E2E_TARGET_KEY));
  assert.equal(new Set(SLACK_TARGET_KEYS).size, SLACK_TARGET_KEYS.length);
  for (const key of [...SLACK_TARGET_KEYS, E2E_TARGET_KEY]) {
    assert.equal(key.length, 43, key);
    assert.equal(decodeBase64url(key)?.length, 32, key);
  }
});
