import assert from "node:assert/strict";
import { test } from "node:test";
import { heldStatus } from "./send-lock.ts";

test("a report from before a new send reads as idle", () => {
  assert.equal(heldStatus({ status: "done", newSend: 0 }, 1), "idle");
  assert.equal(heldStatus({ status: "active", newSend: 0 }, 1), "idle");
});

test("a report on the current new send still counts", () => {
  assert.equal(heldStatus({ status: "done", newSend: 1 }, 1), "done");
  assert.equal(heldStatus({ status: "active", newSend: 0 }, 0), "active");
});
