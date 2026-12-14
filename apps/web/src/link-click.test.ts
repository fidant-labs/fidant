import assert from "node:assert/strict";
import { test } from "node:test";
import { browserHandles } from "./link-click.ts";

const plain = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };

test("a plain left click on a same-site link stays in the app", () => {
  assert.equal(browserHandles("/how", undefined, plain), false);
  assert.equal(browserHandles("/how", "", plain), false);
});

test("a target, an off-site href or a modified click goes to the browser", () => {
  assert.equal(browserHandles("/request-template.txt", "_blank", plain), true);
  assert.equal(browserHandles("https://example.com/", undefined, plain), true);
  assert.equal(browserHandles("mailto:a@example.com", undefined, plain), true);
  assert.equal(browserHandles("/how", undefined, { ...plain, button: 1 }), true);
  for (const key of ["metaKey", "ctrlKey", "shiftKey", "altKey"] as const) {
    assert.equal(browserHandles("/how", undefined, { ...plain, [key]: true }), true, key);
  }
});
