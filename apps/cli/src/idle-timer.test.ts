import assert from "node:assert/strict";
import { test } from "node:test";
import { idleTimer } from "./idle-timer.ts";

test("expires exactly at the deadline when nobody shows up", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let expired = 0;
  const timer = idleTimer(1000, () => expired++);
  t.mock.timers.tick(999);
  assert.equal(expired, 0);
  t.mock.timers.tick(1);
  assert.equal(expired, 1);
  timer.stop();
});

test("does not cut off a recipient who is active at the deadline", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let expired = 0;
  const timer = idleTimer(1000, () => expired++);
  t.mock.timers.tick(500);
  timer.update(false);
  t.mock.timers.tick(10_000);
  assert.equal(expired, 0);
  timer.stop();
});

test("waits a full window again after the recipient drops", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let expired = 0;
  const timer = idleTimer(1000, () => expired++);
  t.mock.timers.tick(700);
  timer.update(false);
  t.mock.timers.tick(2000);
  timer.update(true);
  t.mock.timers.tick(999);
  assert.equal(expired, 0);
  t.mock.timers.tick(1);
  assert.equal(expired, 1);
  timer.stop();
});

test("update(true) on a running window starts a full one", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let expired = 0;
  const timer = idleTimer(1000, () => expired++);
  t.mock.timers.tick(700);
  timer.update(true);
  t.mock.timers.tick(999);
  assert.equal(expired, 0);
  t.mock.timers.tick(1);
  assert.equal(expired, 1);
  timer.stop();
});
