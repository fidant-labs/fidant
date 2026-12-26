import assert from "node:assert/strict";
import { test } from "node:test";
import type { OpenPath } from "@fidant/transfer/peer";
import type { ReceiverEnd } from "@fidant/transfer/receiver-controller";
import { type ActivityLog, REJOIN_MS } from "./activity.ts";
import { type RequestReport, requestReporter } from "./request-activity.ts";

/** A card's log: `page()` is a receive page's reporter, `lines()` what the log says. */
function card(group = false) {
  let log: ActivityLog = [];
  const numbers = new Map<string, number>();
  const numberOf = (key: string) => {
    numbers.set(key, numbers.get(key) ?? numbers.size + 1);
    return numbers.get(key) as number;
  };
  return {
    page: () =>
      requestReporter(
        (change) => {
          log = change(log);
        },
        group ? numberOf : undefined,
      ),
    times: () => log.map(({ at, event }) => [at, event]),
    lines: () =>
      log.map(({ event, sender }) => (sender === undefined ? event : `${sender} ${event}`)),
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const sender = (key = "A"): RequestReport => ({ type: "sender", key });
const connected = (path: OpenPath | undefined): RequestReport => ({
  type: "connected",
  path: Promise.resolve(path),
});
/** A connection whose route isn't known yet. */
const unread: RequestReport = { type: "connected", path: new Promise(() => {}) };
const over = (end?: ReceiverEnd): RequestReport => ({ type: "over", ...(end && { end }) });
const failed = (reason: "checksum" | "outdated") => over({ type: "failed", reason });
const lost = over({ type: "error", problem: "lost" });
const waiting: RequestReport = { type: "waiting" };
const connecting: RequestReport = { type: "connecting" };
const asked: RequestReport = { type: "relay-wait" };
const allowed: RequestReport = { type: "relay-allowed" };
const receiving: RequestReport = { type: "receiving" };
const received: RequestReport = { type: "received" };

async function linesOf(...reports: RequestReport[]) {
  const { page, lines } = card();
  const report = page();
  for (const each of reports) {
    report(each);
    await settle();
  }
  return lines();
}

test("a sender that couldn't connect, then one that delivered", async () => {
  assert.deepEqual(
    await linesOf(
      waiting,
      connecting,
      sender(),
      waiting,
      connecting,
      sender(),
      connected("stun"),
      receiving,
      receiving,
      received,
      over({ type: "received" }),
      over(),
    ),
    ["opened", "failed", "opened", "direct", "receiving", "received"],
  );
});

test("waiting, a sender that turns the join away and socket events add no line", async () => {
  assert.deepEqual(
    await linesOf(
      waiting,
      { type: "socket-open" },
      connecting,
      waiting,
      connecting,
      { type: "socket-closed", code: 1006 },
      lost,
    ),
    [],
  );
});

test("a connection that opened but ended before its route was read did connect", async () => {
  for (const end of [waiting, lost, over()]) {
    assert.deepEqual(await linesOf(sender(), unread, end), ["opened", "connected", "ended"]);
  }
});

test("the route is where the connection opened, also when it comes last, from a page that is gone", async () => {
  const { page, lines } = card();
  let read = (_path: OpenPath) => {};
  const path = new Promise<OpenPath>((resolve) => {
    read = resolve;
  });
  [sender(), { type: "connected", path } as const, receiving, received, over()].forEach(page());
  assert.deepEqual(lines(), ["opened", "connected", "receiving", "received"]);
  read("relay");
  await settle();
  assert.deepEqual(lines(), ["opened", "relay", "receiving", "received"]);
});

test("a route that changes gets a line only when it moves on or off the relay", async () => {
  assert.deepEqual(
    await linesOf(
      sender(),
      connected("direct"),
      { type: "path", path: "stun" },
      { type: "path", path: "relay" },
      { type: "path", path: "direct" },
    ),
    ["opened", "direct", "relay", "direct"],
  );
});

test("a connection whose route isn't known claims none, and its next route is its own", async () => {
  const unknown: RequestReport = { type: "path", path: undefined };
  assert.deepEqual(await linesOf(sender(), connected(undefined), unknown, receiving), [
    "opened",
    "connected",
    "receiving",
  ]);
  assert.deepEqual(
    await linesOf(sender(), connected("direct"), unknown, { type: "path", path: "relay" }),
    ["opened", "direct", "relay"],
  );
});

test("a submission our relay carried a part of gets no direct line", async () => {
  const relay: RequestReport = { type: "path", path: "relay" };
  const direct: RequestReport = { type: "path", path: "direct" };
  assert.deepEqual(
    await linesOf(sender(), connected("relay"), receiving, direct, relay, received),
    ["opened", "relay", "receiving", "received"],
  );
  assert.deepEqual(await linesOf(sender(), connected("direct"), receiving, relay, direct), [
    "opened",
    "direct",
    "receiving",
    "relay",
  ]);
});

test("the join that follows our relay's grant goes on with the same connection", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.deepEqual(
    await linesOf(
      sender(),
      asked,
      asked,
      allowed,
      waiting,
      connecting,
      sender(),
      connected("relay"),
      waiting,
    ),
    ["opened", "asked", "relay", "ended"],
  );
});

test("a sender that leaves during the ask has an end, and the next opening its own line", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const lines = ["opened", "asked", "failed", "opened"];
  assert.deepEqual(await linesOf(sender(), asked, waiting, connecting, sender()), lines);
  assert.deepEqual(await linesOf(sender("A"), asked, allowed, waiting, sender("B")), lines);
});

test("a sender that leaves once it allowed our relay ends when its join was due, and is a new opening later", (t) => {
  // A hidden tab runs its timers late.
  for (const timerRan of [true, false]) {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
    const { page, times } = card();
    const report = page();
    [sender(), asked, allowed, waiting].forEach(report);
    if (timerRan) {
      t.mock.timers.tick(REJOIN_MS);
    }
    const shown = [
      [0, "opened"],
      [0, "asked"],
      [REJOIN_MS, "failed"],
    ];
    if (timerRan) {
      assert.deepEqual(times(), shown);
    }
    t.mock.timers.setTime(REJOIN_MS + 60_000);
    report(sender());
    assert.deepEqual(times(), [...shown, [REJOIN_MS + 60_000, "opened"]]);
    t.mock.timers.reset();
  }
});

test("a connection's end depends on how far it came and on how it ended", async () => {
  const start = [sender(), connected("direct")];
  const shown = ["opened", "direct"];
  assert.deepEqual(await linesOf(...start, over({ type: "declined" })), [...shown, "refused"]);
  assert.deepEqual(await linesOf(...start, receiving, lost), [...shown, "receiving", "broken"]);
  assert.deepEqual(await linesOf(...start, receiving, failed("checksum")), [
    ...shown,
    "receiving",
    "damaged",
  ]);
  assert.deepEqual(await linesOf(sender(), failed("outdated")), ["opened", "outdated"]);
});

test("a group's connection says how it ended, and a sender cut for stalling isn't declined", () => {
  for (const [end, line] of [
    [failed("checksum"), "damaged"],
    [over({ type: "declined" }), "broken"],
  ] as const) {
    const { page, lines } = card(true);
    [sender(), unread, receiving, end].forEach(page());
    assert.equal(lines().at(-1), `1 ${line}`);
  }
});

test("Stop while receiving ends the connection, and what still arrived counts as received", async () => {
  const start = [sender(), connected("direct"), receiving, over()];
  const lines = ["opened", "direct", "receiving"];
  assert.deepEqual(await linesOf(...start), [...lines, "broken"]);
  assert.deepEqual(await linesOf(...start, received), [...lines, "received"]);
});

test("two connections of one sender at once each keep their own thread", async () => {
  const { page, lines } = card(true);
  const [first, second, other] = [page(), page(), page()];
  first(sender("A"));
  second(sender("A"));
  other(sender("B"));
  second(connected("relay"));
  first(lost);
  second(receiving);
  other(connected("direct"));
  second(received);
  other(over());
  await settle();
  assert.deepEqual(lines(), [
    "1 opened",
    "1 opened",
    "2 opened",
    "1 relay",
    "1 failed",
    "1 receiving",
    "2 direct",
    "1 received",
    "2 ended",
  ]);
});
