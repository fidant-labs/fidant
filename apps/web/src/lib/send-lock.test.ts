import assert from "node:assert/strict";
import { test } from "node:test";
import { heldStatus, sendLock, sendRoute } from "./send-lock.ts";

test("a send on its way or delivered and not cleared locks: only an empty page doesn't", () => {
  assert.equal(sendLock({ send: "idle", secret: "idle" }), undefined);
  assert.equal(sendLock({ send: "done", secret: "idle" }), "send");
  assert.equal(sendLock({ send: "idle", secret: "done" }), "secret");
  assert.equal(sendLock({ send: "idle", secret: "active" }), "secret");
  assert.equal(sendLock({ send: "done", secret: "done" }), "both");
  assert.equal(sendLock({ send: "active", secret: "done" }), "both");
  assert.equal(sendLock({ send: "active", secret: "active" }), "both");
});

test("under a lock to one mode, both addresses lead to it", () => {
  assert.equal(sendRoute("send", "secret"), "secret");
  assert.equal(sendRoute("secret", "secret"), "secret");
  assert.equal(sendRoute("secret", "send"), "send");
  assert.equal(sendRoute("send", "send"), "send");
});

test("with no lock, or both modes on their way, each address keeps its mode", () => {
  for (const lock of [undefined, "both"] as const) {
    assert.equal(sendRoute("send", lock), "send");
    assert.equal(sendRoute("secret", lock), "secret");
  }
});

test("the dev panel's pinned mode shows whatever the other holds", () => {
  assert.equal(sendRoute("send", "secret", "send"), "send");
  assert.equal(sendRoute("secret", "send", "secret"), "secret");
  assert.equal(sendRoute("send", "secret", "secret"), "secret");
});

test("a done report from before a new send doesn't bring the lock back", () => {
  const before = { status: "done", newSend: 0 } as const;
  assert.equal(heldStatus(before, 1), "idle");
  assert.equal(sendLock({ send: heldStatus(before, 1), secret: heldStatus(before, 1) }), undefined);
  assert.equal(heldStatus({ status: "active", newSend: 0 }, 1), "idle");
});

test("a report on the current new send still counts", () => {
  const current = { status: "done", newSend: 1 } as const;
  assert.equal(heldStatus(current, 1), "done");
  assert.equal(sendLock({ send: heldStatus(current, 1), secret: "idle" }), "send");
  assert.equal(heldStatus({ status: "active", newSend: 0 }, 0), "active");
});
