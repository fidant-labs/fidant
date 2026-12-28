import assert from "node:assert/strict";
import { test } from "node:test";
import type { Link } from "@fidant/transfer/link";
import {
  CHECK_ATTEMPTS,
  initialSenderState,
  type SenderAction,
  type SenderState,
  update,
} from "@fidant/transfer/sender-state";
import { type ActivityLog, append, lineOf, MAX_LINES } from "./activity.ts";
import { type ActivityLogs, nextSendLogs } from "./send-activity.ts";

const link = (linkId: string): Link => ({
  linkId,
  secret: "s",
  url: `https://fidant.test/${linkId}#s`,
});
const joined = (attempt: string, turn = true): SenderAction => ({
  type: "joined",
  linkId: "a",
  attempt,
  iceServers: [],
  turn,
  allowRelay: turn,
});
const path = (attempt: string, way: "direct" | "stun" | "relay" | undefined): SenderAction => ({
  type: "path",
  linkId: "a",
  attempt,
  path: way,
});
const on = (type: "channel-open" | "checked" | "check-differs" | "accepted" | "left" | "timeout") =>
  ({ type, linkId: "a" }) as const;

/** Runs `actions` through the real reducer, one a second. A number waits that many seconds more. */
function run(actions: (SenderAction | number)[], check = false) {
  let state: SenderState = initialSenderState;
  let logs: ActivityLogs = new Map();
  let at = 0;
  for (const action of [
    { type: "add", link: link("a"), name: "Anna", check } satisfies SenderAction,
    ...actions,
  ]) {
    if (typeof action === "number") {
      at += action * 1000;
      continue;
    }
    const next = update(state, action).state;
    logs = nextSendLogs(logs, state, next, action, at);
    state = next;
    at += 1000;
  }
  return logs;
}
const shown = (log: ActivityLog = []) => log.map(({ at, event }) => ({ at, event }));
const events = (actions: (SenderAction | number)[], check?: boolean) =>
  run(actions, check)
    .get("Anna")
    ?.map((line) => line.event);

test("a failed try stays in the log after the one that delivered, each line with its time", () => {
  const log = run([
    joined("1"),
    on("left"),
    joined("2"),
    on("channel-open"),
    path("2", "stun"),
    on("accepted"),
    { type: "progress", linkId: "a", bytesSent: 5 },
    { type: "progress", linkId: "a", bytesSent: 9 },
    { type: "receipt", linkId: "a", match: true },
  ]).get("Anna");
  assert.deepEqual(shown(log), [
    { at: 0, event: "created" },
    { at: 1000, event: "opened" },
    { at: 2000, event: "failed" },
    { at: 3000, event: "opened" },
    { at: 4000, event: "direct" },
    { at: 6000, event: "sending" },
    { at: 9000, event: "delivered" },
  ]);
});

const asking: SenderAction[] = [
  joined("1", false),
  { type: "turn-up", linkId: "a", attempt: "1" },
  { type: "stalled", linkId: "a" },
];
const allow: SenderAction = { type: "allow", linkId: "a" };

test("the relay's ask, its answer and the join that follows by itself", () => {
  assert.deepEqual(
    events([...asking, allow, joined("2"), on("channel-open"), path("2", "relay")]),
    ["created", "opened", "asked", "allowed", "relay"],
  );
  assert.deepEqual(
    events([...asking.slice(0, 2), { type: "stalled", linkId: "a", allowRelay: true }]),
    ["created", "opened", "asked", "allowed"],
  );
});

test("a join long after the relay was allowed is a new opening", () => {
  assert.deepEqual(events([...asking, allow, 60, joined("2")]), [
    "created",
    "opened",
    "asked",
    "allowed",
    "opened",
  ]);
});

test("a recipient that leaves while the sender is asked couldn't connect", () => {
  assert.deepEqual(events([...asking, on("left"), joined("2")]), [
    "created",
    "opened",
    "asked",
    "failed",
    "opened",
  ]);
});

test("a route read after the sending started is where the connection opened", () => {
  const open = [joined("1"), on("channel-open"), on("accepted")];
  assert.deepEqual(events(open), ["created", "opened", "connected", "sending"]);
  assert.deepEqual(events([...open, path("1", "stun")]), [
    "created",
    "opened",
    "direct",
    "sending",
  ]);
});

test("a route read before its own channel opened never lands on an older attempt's line", () => {
  const first = [joined("1"), on("channel-open"), { type: "dropped", linkId: "a" } as const];
  const start = ["created", "opened", "connected", "ended", "opened"];
  const second = [...first, joined("2"), path("2", "relay")];
  assert.deepEqual(events(second), start);
  assert.deepEqual(events([...second, { type: "unsendable", linkId: "a" }]), [...start, "unsent"]);
  assert.deepEqual(events([...second, on("channel-open")]), [...start, "relay"]);
});

test("a line keeps its id as the oldest go", () => {
  let log = run([joined("1")]).get("Anna") ?? [];
  const { id } = log.at(-1) ?? {};
  for (let i = 1; i < MAX_LINES; i++) {
    log = append(log, lineOf("opened", i));
  }
  assert.equal(log.length, MAX_LINES);
  assert.equal(log[0]?.id, id);
});

test("an attempt whose end locks the link says how it ended, then that the link is dead", () => {
  const tries = (how: "check-differs" | "timeout") =>
    Array.from({ length: CHECK_ATTEMPTS }, (_, i) => [
      joined(`${i}`),
      on("channel-open"),
      on(how),
    ]).flat();
  assert.deepEqual(events(tries("check-differs"), true)?.slice(-3), [
    "connected",
    "differed",
    "closed",
  ]);
  assert.deepEqual(events(tries("timeout"), true)?.slice(-3), ["connected", "expired", "closed"]);
  const sending = [joined("1"), on("channel-open"), on("accepted")];
  assert.deepEqual(
    events([...sending, { type: "file-lost" }, { type: "dropped", linkId: "a" }])?.slice(-3),
    ["sending", "interrupted", "closed"],
  );
  assert.deepEqual(events([joined("1"), { type: "file-lost" }]), [
    "created",
    "opened",
    "failed",
    "closed",
  ]);
});

test("an emailed link the server let go of no longer works", () => {
  const state = update(initialSenderState, {
    type: "add",
    link: link("a"),
    name: "Anna",
    email: "anna@example.test",
  }).state;
  const lost: SenderAction = { type: "server-lost" };
  assert.deepEqual(
    shown(nextSendLogs(new Map(), state, update(state, lost).state, lost, 7).get("Anna")),
    [{ at: 7, event: "closed" }],
  );
});

test("the safety number's answers", () => {
  assert.deepEqual(
    events(
      [
        joined("1"),
        on("channel-open"),
        on("check-differs"),
        joined("2"),
        on("channel-open"),
        on("timeout"),
        joined("3"),
        on("channel-open"),
        on("checked"),
      ],
      true,
    ),
    [
      "created",
      "opened",
      "connected",
      "differed",
      "opened",
      "connected",
      "expired",
      "opened",
      "connected",
      "confirmed",
    ],
  );
});

test("the ways an open connection ends", () => {
  const open = [joined("1"), on("channel-open"), path("1", "direct")];
  const start = ["created", "opened", "direct"];
  const drop: SenderAction = { type: "dropped", linkId: "a" };
  assert.deepEqual(events([...open, drop]), [...start, "ended"]);
  assert.deepEqual(events([...open, { type: "declined", linkId: "a" }]), [...start, "declined"]);
  assert.deepEqual(events([...open, on("accepted"), drop]), [...start, "sending", "interrupted"]);
  assert.deepEqual(events([...open, on("accepted"), { type: "declined", linkId: "a" }]), [
    ...start,
    "sending",
    "declined",
  ]);
  assert.deepEqual(
    events([...open, on("accepted"), { type: "receipt", linkId: "a", match: false }]),
    [...start, "sending", "damaged"],
  );
  assert.deepEqual(events([{ type: "file-lost" }]), ["created", "closed"]);
});

test("a route that changes gets a line only when it moves on or off the relay", () => {
  assert.deepEqual(
    events([
      joined("1"),
      on("channel-open"),
      path("1", "direct"),
      path("1", "stun"),
      path("1", "relay"),
      path("1", "direct"),
    ]),
    ["created", "opened", "direct", "relay", "direct"],
  );
});

test("a connection whose route isn't known stays connected, and claims none when it can't be read later", () => {
  const open = [joined("1"), on("channel-open"), path("1", undefined)];
  assert.deepEqual(events([...open, on("accepted")]), [
    "created",
    "opened",
    "connected",
    "sending",
  ]);
  assert.deepEqual(
    events([joined("1"), on("channel-open"), path("1", "direct"), path("1", undefined)]),
    ["created", "opened", "direct"],
  );
  // The next connection's unread route leaves the lines of the one before alone.
  assert.deepEqual(
    events([
      ...open,
      { type: "dropped", linkId: "a" },
      joined("2"),
      on("channel-open"),
      path("2", "direct"),
      path("2", undefined),
      path("2", "relay"),
    ]),
    ["created", "opened", "connected", "ended", "opened", "direct", "relay"],
  );
});

test("each connection's lines name its own route, also when it continues a relayed transfer", () => {
  assert.deepEqual(
    events([
      joined("1"),
      on("channel-open"),
      path("1", "relay"),
      on("accepted"),
      path("1", "direct"),
      { type: "dropped", linkId: "a" },
      joined("2"),
      path("2", "direct"),
      on("channel-open"),
      { type: "accepted", linkId: "a", resumed: true },
      path("2", "relay"),
    ]),
    [
      "created",
      "opened",
      "relay",
      "sending",
      "direct",
      "interrupted",
      "opened",
      "direct",
      "sending",
      "relay",
    ],
  );
});

test("a link that replaces one whose email was refused is a new link in the same log", () => {
  const state = update(initialSenderState, {
    type: "add",
    link: link("a"),
    name: "Anna",
    email: "anna@example.test",
  }).state;
  const refused: SenderAction = {
    type: "email",
    linkId: "a",
    status: "failed",
    fresh: link("b"),
  };
  const next = update(state, refused).state;
  const logs = new Map([["Anna", [lineOf("created", 0)]]]);
  assert.deepEqual(shown(nextSendLogs(logs, state, next, refused, 7).get("Anna")), [
    { at: 0, event: "created" },
    { at: 7, event: "created" },
  ]);
});

test("a removed link's log goes with it, and so do all on a new send", () => {
  assert.deepEqual([...run([{ type: "remove", linkId: "a" }])], []);
  assert.deepEqual([...run([{ type: "reset" }])], []);
  assert.deepEqual(
    events([
      { type: "remove", linkId: "a" },
      { type: "add", link: link("c"), name: "Anna" },
    ]),
    ["created"],
  );
});

test("a link opened over and over keeps only the newest lines", () => {
  const log = run(
    Array.from({ length: MAX_LINES }, (_, i) => [joined(`${i}`), on("left")]).flat(),
  ).get("Anna");
  assert.equal(log?.length, MAX_LINES);
  assert.equal(log?.at(-1)?.event, "failed");
});
