import assert from "node:assert/strict";
import { test } from "node:test";
import { connectedAfter, fingerprintLine } from "./fingerprint-line.ts";

test("a verdict on a sender who is gone is said in the past", () => {
  assert.equal(fingerprintLine("match", true), "match");
  assert.equal(fingerprintLine("no-match", true), "no-match");
  assert.equal(fingerprintLine("match", false), "matched");
  assert.equal(fingerprintLine("no-match", false), "didnt-match");
  for (const connected of [true, false]) {
    assert.equal(fingerprintLine("no-sender", connected), "no-sender");
    assert.equal(fingerprintLine("incomplete", connected), "incomplete");
  }
});

test("a sender counts as connected from its pairing until that ends", () => {
  assert.equal(connectedAfter({ type: "paired" }, false), true);
  assert.equal(connectedAfter({ type: "over" }, true), false);
  assert.equal(connectedAfter({ type: "waiting" }, true), false);
  assert.equal(connectedAfter({ type: "receiving" }, true), true);
  // Another sender's try, before its key is known or taken, is no connection to the one before.
  for (const type of ["waiting", "connecting"] as const) {
    assert.equal(connectedAfter({ type }, false), false);
  }
  assert.equal(connectedAfter({ type: "sender", key: "B" }, false), false);
});
