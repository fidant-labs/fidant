import assert from "node:assert/strict";
import { test } from "node:test";
import { idleTimer } from "./idle-timer.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("expires when nobody shows up", async () => {
  let expired = 0;
  const timer = idleTimer(20, () => expired++);
  await sleep(60);
  timer.stop();
  assert.equal(expired, 1);
});

test("does not cut off a recipient who is active at the deadline", async () => {
  let expired = 0;
  const timer = idleTimer(30, () => expired++);
  await sleep(10);
  timer.update(false);
  await sleep(80);
  assert.equal(expired, 0);
  timer.stop();
});

test("waits again, from the start, after the recipient drops", async () => {
  let expired = 0;
  const timer = idleTimer(40, () => expired++);
  await sleep(25);
  timer.update(false);
  await sleep(40);
  timer.update(true);
  await sleep(20);
  assert.equal(expired, 0);
  await sleep(50);
  assert.equal(expired, 1);
  timer.stop();
});
