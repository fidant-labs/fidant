import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActivityLog } from "./activity.ts";
import { nextRequestLog, type RequestReport } from "./request-activity.ts";

const run = (reports: (RequestReport | [RequestReport, number])[]) =>
  reports.reduce<ActivityLog>(
    (log, each, at) =>
      Array.isArray(each)
        ? nextRequestLog(log, each[0], at, each[1])
        : nextRequestLog(log, each, at),
    [],
  );
const events = (...reports: RequestReport[]) => run(reports).map((line) => line.event);

test("a sender that couldn't connect, then one that delivered", () => {
  assert.deepEqual(
    run([
      "created",
      "waiting",
      "connecting",
      "waiting",
      "connecting",
      "stun",
      "receiving",
      "received",
    ]),
    [
      { at: 0, event: "created", sender: undefined },
      { at: 2, event: "opened", sender: undefined },
      { at: 3, event: "failed", sender: undefined },
      { at: 4, event: "opened", sender: undefined },
      { at: 5, event: "direct", sender: undefined },
      { at: 6, event: "receiving", sender: undefined },
      { at: 7, event: "received", sender: undefined },
    ],
  );
});

test("waiting for a sender, retrying and socket events add no line", () => {
  assert.deepEqual(
    events("created", "waiting", "socket-open", "over", "waiting", "socket-closed", "peer-closed"),
    ["created"],
  );
});

test("the wait for our relay and the join that follows it are one connection", () => {
  assert.deepEqual(
    events("created", "waiting", "connecting", "relay-wait", "waiting", "connecting", "relay"),
    ["created", "opened", "asked", "relay"],
  );
  assert.deepEqual(events("created", "connecting", "relay-wait", "over"), [
    "created",
    "opened",
    "asked",
    "failed",
  ]);
});

test("a connection's end depends on how far it came", () => {
  const start: RequestReport[] = ["created", "connecting", "direct"];
  const lines = ["created", "opened", "direct"];
  assert.deepEqual(events(...start, "over", "waiting"), [...lines, "ended"]);
  assert.deepEqual(events(...start, "waiting"), [...lines, "ended"]);
  assert.deepEqual(events(...start, "refused"), [...lines, "refused"]);
  assert.deepEqual(events(...start, "receiving", "receiving", "over"), [
    ...lines,
    "receiving",
    "broken",
  ]);
  assert.deepEqual(events(...start, "receiving", "damaged"), [...lines, "receiving", "damaged"]);
  assert.deepEqual(events("created", "connecting", "outdated"), ["created", "opened", "outdated"]);
});

test("a path read late keeps an interrupted transfer interrupted", () => {
  assert.deepEqual(events("created", "connecting", "receiving", "direct", "over"), [
    "created",
    "opened",
    "receiving",
    "direct",
    "broken",
  ]);
});

test("a group's senders, active at once, each keep their own thread", () => {
  assert.deepEqual(
    run([
      "created",
      ["connecting", 1],
      ["connecting", 2],
      ["direct", 1],
      ["relay", 2],
      ["receiving", 1],
      ["received", 1],
      ["over", 1],
      ["over", 2],
    ]).map(({ event, sender }) => (sender === undefined ? event : `${sender} ${event}`)),
    [
      "created",
      "1 opened",
      "2 opened",
      "1 direct",
      "2 relay",
      "1 receiving",
      "1 received",
      "2 ended",
    ],
  );
});
