import assert from "node:assert/strict";
import { test } from "node:test";
import { type EmailStatus, MAX_LINKS } from "@fidant/protocol";
import { createLink, type Link } from "./link.ts";
import type { OpenPath } from "./peer.ts";
import {
  armedLinks,
  arrivalNote,
  CHECK_ATTEMPTS,
  CHECK_DIFFERS,
  CHECK_EXPIRED,
  CHECK_LIMIT,
  CHECK_TIMEOUT_MS,
  CHECKSUM_MISMATCH,
  checkNote,
  emailBound,
  FILE_LOST,
  findRecipient,
  hostedLinks,
  INTERRUPTED,
  initialSenderState,
  LINK_CLOSED,
  RECIPIENT_OUTDATED,
  type Recipient,
  refusesRelay,
  SENDER_OUTDATED,
  SETUP_TIMEOUT_MS,
  type SenderAction,
  type SenderEffect,
  type SenderState,
  TOO_SLOW,
  TOO_SMALL_FOR_TEXT,
  turnLinks,
  unmarked,
  update,
  wentStraight,
} from "./sender-state.ts";

const ORIGIN = "https://192.168.1.5:8443";
/** Attempt IDs, one per join. */
const A = "attemptAAAAAAAAAAAAAAA";
const B = "attemptBBBBBBBBBBBBBBB";
const C = "attemptCCCCCCCCCCCCCCC";
const TURN = [{ urls: ["turn:127.0.0.1:3478"], username: "1700000000", credential: "hmac" }];

/** Applies actions in order and collects every effect. */
function run(
  state: SenderState,
  ...actions: SenderAction[]
): { state: SenderState; effects: SenderEffect[] } {
  const effects: SenderEffect[] = [];
  for (const action of actions) {
    const result = update(state, action);
    state = result.state;
    effects.push(...result.effects);
  }
  return { state, effects };
}

function withRecipient(name = "Anna") {
  const link = createLink(ORIGIN);
  const { state } = run(initialSenderState, { type: "add", link, name });
  return { state, linkId: link.linkId, link };
}

function statusOf(state: SenderState, linkId: string) {
  return findRecipient(state, linkId)?.status;
}

function joined(linkId: string, attempt: string, turn = true): SenderAction {
  return { type: "joined", linkId, attempt, iceServers: [], turn, allowRelay: turn };
}

/** A join from a sender that can't restart ICE (the CLI). */
function joinedNoRestart(linkId: string, attempt: string): SenderAction {
  return {
    type: "joined",
    linkId,
    attempt,
    iceServers: [],
    turn: true,
    allowRelay: true,
    restarts: false,
  };
}

test("add creates a waiting recipient from a link and keeps insertion order", () => {
  const a = createLink(ORIGIN);
  const b = createLink(ORIGIN);
  const { state, effects } = run(
    initialSenderState,
    { type: "add", link: a, name: "Anna" },
    { type: "add", link: b, name: "Erik" },
  );
  assert.deepEqual(effects, []);
  assert.deepEqual(state.recipients, [
    { name: "Anna", ...a, status: "waiting", bytesSent: 0 },
    { name: "Erik", ...b, status: "waiting", bytesSent: 0 },
  ]);
  assert.deepEqual(initialSenderState.recipients, [], "initial state untouched");
});

test("add ignores a duplicate link ID and stops at MAX_LINKS", () => {
  const { state, link } = withRecipient();
  assert.equal(update(state, { type: "add", link, name: "Other" }).state, state);

  let full = initialSenderState;
  for (let i = 0; i < MAX_LINKS; i++) {
    full = update(full, { type: "add", link: createLink(ORIGIN), name: `R${i}` }).state;
  }
  assert.equal(full.recipients.length, MAX_LINKS);
  const extra = update(full, { type: "add", link: createLink(ORIGIN), name: "Extra" });
  assert.equal(extra.state, full);
});

test("a relay refused by the sender or the server starts without TURN servers", () => {
  // The server sends STUN and TURN URLs in one entry with the credential.
  const mixed = {
    urls: ["stun:127.0.0.1:3478", "turn:127.0.0.1:3478?transport=udp"],
    username: "1700000000",
    credential: "hmac",
  };
  for (const [turn, allowRelay] of [
    [false, true],
    [true, false],
  ] as const) {
    const { state: s0, linkId } = withRecipient();
    const joined = update(s0, {
      type: "joined",
      linkId,
      attempt: A,
      iceServers: [mixed, ...TURN],
      turn,
      allowRelay,
    });
    assert.deepEqual(joined.effects, [
      { type: "start", linkId, attempt: A, iceServers: [{ urls: ["stun:127.0.0.1:3478"] }] },
    ]);
    // The backstop and the offer's word are the sender's own choice alone: a relay this build
    // doesn't know, which the recipient does, still carries the file.
    assert.equal(findRecipient(joined.state, linkId)?.relayAllowed, allowRelay);
    const relayed = update(joined.state, { type: "path", linkId, attempt: A, path: "relay" });
    assert.equal(statusOf(relayed.state, linkId), allowRelay ? "connecting" : "waiting");
  }
});

test("a full delivery walks waiting → connecting → offered → receiving → delivered", () => {
  const { state: s0, linkId } = withRecipient();

  const s1 = update(s0, {
    type: "joined",
    linkId,
    attempt: A,
    iceServers: TURN,
    turn: true,
    allowRelay: true,
  });
  assert.equal(statusOf(s1.state, linkId), "connecting");
  assert.deepEqual(s1.effects, [{ type: "start", linkId, attempt: A, iceServers: TURN }]);
  assert.equal(statusOf(s0, linkId), "waiting", "previous state not mutated");

  const s2 = update(s1.state, { type: "channel-open", linkId });
  assert.equal(statusOf(s2.state, linkId), "offered");
  assert.deepEqual(s2.effects, []);

  const s3 = update(s2.state, { type: "accepted", linkId });
  assert.equal(statusOf(s3.state, linkId), "receiving");
  assert.deepEqual(s3.effects, []);

  const s4 = update(s3.state, { type: "progress", linkId, bytesSent: 4096 });
  assert.equal(findRecipient(s4.state, linkId)?.bytesSent, 4096);
  assert.equal(findRecipient(s3.state, linkId)?.bytesSent, 0, "previous state not mutated");

  const s5 = update(s4.state, { type: "receipt", linkId, match: true });
  assert.equal(statusOf(s5.state, linkId), "delivered");
  assert.equal(findRecipient(s5.state, linkId)?.bytesSent, 4096);
  assert.deepEqual(s5.effects, [{ type: "close", linkId }]);
});

test("a join after delivery is refused as used and changes nothing", () => {
  const { state: s0, linkId } = withRecipient();
  const { state } = run(
    s0,
    joined(linkId, A),
    { type: "channel-open", linkId },
    { type: "accepted", linkId },
    { type: "receipt", linkId, match: true },
  );
  const result = update(state, joined(linkId, A));
  assert.equal(result.state, state);
  assert.deepEqual(result.effects, [{ type: "refuse", linkId, attempt: A, reason: "used" }]);
});

test("a join while connecting, offered or receiving is refused as busy", () => {
  const { state: s0, linkId } = withRecipient();
  const steps: SenderAction[] = [
    joined(linkId, A),
    { type: "channel-open", linkId },
    { type: "accepted", linkId },
  ];
  let state = s0;
  for (const step of steps) {
    state = update(state, step).state;
    const result = update(state, joined(linkId, B));
    assert.equal(result.state, state, `after ${step.type}`);
    assert.deepEqual(result.effects, [{ type: "refuse", linkId, attempt: B, reason: "busy" }]);
  }
});

test("a join again with the active attempt restarts it and refuses nothing", () => {
  const { state: s0, linkId } = withRecipient();
  const again: SenderAction = {
    type: "joined",
    linkId,
    attempt: A,
    iceServers: TURN,
    turn: true,
    allowRelay: true,
  };
  let state = s0;
  for (const step of [
    joined(linkId, A),
    { type: "channel-open", linkId },
    { type: "accepted", linkId },
    { type: "progress", linkId, bytesSent: 7 },
  ] satisfies SenderAction[]) {
    state = update(state, step).state;
    const result = update(state, again);
    assert.equal(result.state, state, `after ${step.type}`);
    assert.deepEqual(result.effects, [{ type: "restart", linkId, iceServers: TURN }]);
  }
  // The safety number still stands between the channel and the file.
  const checked = withChecked();
  const checking = run(checked.state, joined(checked.linkId, A), {
    type: "channel-open",
    linkId: checked.linkId,
  }).state;
  const result = update(checking, { ...again, linkId: checked.linkId });
  assert.equal(result.state, checking);
  assert.deepEqual(
    result.effects.map((effect) => effect.type),
    ["restart"],
  );
});

test("a sender that can't restart ICE ends an opened attempt on a join again and asks for a new join", () => {
  for (const reached of ["offered", "receiving"] as const) {
    const { state: s0, linkId } = withRecipient();
    const steps: SenderAction[] = [
      joined(linkId, A),
      { type: "channel-open", linkId },
      { type: "accepted", linkId },
      { type: "progress", linkId, bytesSent: 7 },
    ];
    const { state } = run(s0, ...steps.slice(0, reached === "offered" ? 2 : 4));
    const result = update(state, joinedNoRestart(linkId, A));
    assert.deepEqual(
      findRecipient(result.state, linkId),
      {
        ...findRecipient(s0, linkId),
        status: "waiting",
        bytesSent: 0,
        ended: A,
        ...(reached === "receiving" && { error: INTERRUPTED, unsure: true }),
      },
      reached,
    );
    assert.deepEqual(
      result.effects,
      [
        { type: "refuse", linkId, attempt: A, reason: "turn" },
        { type: "close", linkId },
      ],
      reached,
    );
    // A join again that crossed the refusal is refused with drop; the new attempt starts.
    assert.deepEqual(update(result.state, joinedNoRestart(linkId, A)).effects, [
      { type: "refuse", linkId, attempt: A, reason: "drop" },
    ]);
    const next = update(result.state, joinedNoRestart(linkId, B));
    assert.deepEqual(next.effects, [{ type: "start", linkId, attempt: B, iceServers: [] }]);
    assert.equal(statusOf(next.state, linkId), "connecting");
    assert.equal(findRecipient(next.state, linkId)?.error, undefined);
  }

  // While connecting nothing changes: the peer ignores the restart and the timeout ends it.
  const { state: s0, linkId } = withRecipient();
  const connecting = run(s0, joined(linkId, A)).state;
  const restarted = update(connecting, joinedNoRestart(linkId, A));
  assert.equal(restarted.state, connecting);
  assert.deepEqual(restarted.effects, [{ type: "restart", linkId, iceServers: [] }]);

  // A join with another attempt is still busy.
  const opened = run(s0, joined(linkId, A), { type: "channel-open", linkId }).state;
  assert.deepEqual(update(opened, joinedNoRestart(linkId, B)).effects, [
    { type: "refuse", linkId, attempt: B, reason: "busy" },
  ]);

  // A check recipient's page doesn't join again on turn once its channel opened: drop.
  for (const reached of ["checking", "offered", "receiving"] as const) {
    const checked = withChecked();
    const id = checked.linkId;
    const steps: SenderAction[] = [
      joined(id, A),
      { type: "channel-open", linkId: id },
      { type: "checked", linkId: id },
      { type: "accepted", linkId: id },
    ];
    const count = { checking: 2, offered: 3, receiving: 4 }[reached];
    const { state } = run(checked.state, ...steps.slice(0, count));
    const result = update(state, joinedNoRestart(id, A));
    assert.equal(statusOf(result.state, id), "waiting", reached);
    assert.deepEqual(
      result.effects,
      [
        { type: "refuse", linkId: id, attempt: A, reason: "drop" },
        { type: "close", linkId: id },
      ],
      reached,
    );
    // Only an attempt that ends before both confirmed counts as a failed check.
    assert.equal(
      findRecipient(result.state, id)?.checkFailures,
      reached === "checking" ? 1 : undefined,
      reached,
    );
  }
});

test("a granted link keeps its relay on the new attempt after a turn refusal", () => {
  const { state: s0, linkId } = withRecipient();
  const granted = run(
    s0,
    joined(linkId, A, false),
    { type: "turn-up", linkId, attempt: A },
    {
      type: "stalled",
      linkId,
    },
    { type: "allow", linkId },
  ).state;
  assert.equal(findRecipient(granted, linkId)?.relay, true);
  const opened = run(
    granted,
    { type: "joined", linkId, attempt: B, iceServers: TURN, turn: true, allowRelay: false },
    { type: "channel-open", linkId },
  ).state;
  const ended = update(opened, joinedNoRestart(linkId, B));
  assert.deepEqual(ended.effects, [
    { type: "refuse", linkId, attempt: B, reason: "turn" },
    { type: "close", linkId },
  ]);
  const C = "attemptCCCCCCCCCCCCCCC";
  const next = update(ended.state, {
    type: "joined",
    linkId,
    attempt: C,
    iceServers: TURN,
    turn: true,
    allowRelay: false,
    restarts: false,
  });
  assert.deepEqual(next.effects, [{ type: "start", linkId, attempt: C, iceServers: TURN }]);
  assert.equal(findRecipient(next.state, linkId)?.turn, true);
  assert.equal(findRecipient(next.state, linkId)?.relayAllowed, true, "the grant is a choice too");
});

test("a drop with rejoin refuses with turn once the channel opened, and with drop before or with the check", () => {
  for (const reached of ["connecting", "offered", "receiving"] as const) {
    const { state: s0, linkId } = withRecipient();
    const steps: SenderAction[] = [
      joined(linkId, A),
      { type: "channel-open", linkId },
      { type: "accepted", linkId },
    ];
    const { state } = run(
      s0,
      ...steps.slice(0, { connecting: 1, offered: 2, receiving: 3 }[reached]),
    );
    const result = update(state, { type: "dropped", linkId, rejoin: true });
    const without = update(state, { type: "dropped", linkId });
    assert.deepEqual(result.state, without.state, reached);
    assert.deepEqual(
      result.effects,
      [
        { type: "refuse", linkId, attempt: A, reason: reached === "connecting" ? "drop" : "turn" },
        { type: "close", linkId },
      ],
      reached,
    );
  }
  const checked = withChecked();
  const { state } = run(
    checked.state,
    joined(checked.linkId, A),
    { type: "channel-open", linkId: checked.linkId },
    { type: "checked", linkId: checked.linkId },
  );
  assert.deepEqual(
    update(state, { type: "dropped", linkId: checked.linkId, rejoin: true }).effects,
    [
      { type: "refuse", linkId: checked.linkId, attempt: A, reason: "drop" },
      { type: "close", linkId: checked.linkId },
    ],
  );
  // A timeout never asks for a new join.
  const { state: s0, linkId } = withRecipient();
  const connecting = run(s0, joined(linkId, A)).state;
  assert.deepEqual(update(connecting, { type: "timeout", linkId }).effects, [
    { type: "refuse", linkId, attempt: A, reason: "drop" },
    { type: "close", linkId },
  ]);
});

test("a join again after the attempt ended starts nothing", () => {
  const { state: s0, linkId } = withRecipient();
  const again = joined(linkId, A);
  const receiving = run(
    s0,
    again,
    { type: "channel-open", linkId },
    { type: "accepted", linkId },
    { type: "progress", linkId, bytesSent: 7 },
  ).state;

  const delivered = update(receiving, { type: "receipt", linkId, match: true }).state;
  const used = update(delivered, again);
  assert.equal(used.state, delivered);
  assert.deepEqual(used.effects, [{ type: "refuse", linkId, attempt: A, reason: "used" }]);

  // A join again that crossed the sender's refusal reaches the server after it unbound the
  // attempt, so it pairs as a first join. The recipient ended that attempt: it is refused with
  // "drop" and starts nothing, while a new attempt (Try again, a reload) starts as usual.
  const refused = run(s0, joined(linkId, A, false), { type: "channel-open", linkId }).state;
  const connecting = run(s0, again).state;
  const checking = withChecked();
  const ended: Record<string, SenderState> = {
    dropped: update(receiving, { type: "dropped", linkId }).state,
    timeout: update(connecting, { type: "timeout", linkId }).state,
    left: update(connecting, { type: "left", linkId }).state,
    "server-lost": update(connecting, { type: "server-lost" }).state,
    unsendable: update(connecting, { type: "unsendable", linkId }).state,
    outdated: update(connecting, { type: "outdated", linkId, older: "recipient" }).state,
    mismatch: update(receiving, { type: "receipt", linkId, match: false }).state,
    declined: run(s0, again, { type: "channel-open", linkId }, { type: "declined", linkId }).state,
    relayed: update(refused, { type: "path", linkId, attempt: A, path: "relay" }).state,
  };
  for (const [how, state] of Object.entries(ended)) {
    const result = update(state, again);
    assert.equal(result.state, state, how);
    assert.deepEqual(result.effects, [{ type: "refuse", linkId, attempt: A, reason: "drop" }], how);
    const next = update(state, joined(linkId, B));
    assert.deepEqual(next.effects, [{ type: "start", linkId, attempt: B, iceServers: [] }], how);
    assert.equal(statusOf(next.state, linkId), "connecting", how);
  }
  // A check recipient: the crossed join costs none of its CHECK_ATTEMPTS.
  const differed = run(
    checking.state,
    joined(checking.linkId, A),
    { type: "channel-open", linkId: checking.linkId },
    { type: "check-differs", linkId: checking.linkId },
  ).state;
  const crossed = update(differed, joined(checking.linkId, A));
  assert.equal(crossed.state, differed);
  assert.deepEqual(crossed.effects, [
    { type: "refuse", linkId: checking.linkId, attempt: A, reason: "drop" },
  ]);
  assert.equal(findRecipient(differed, checking.linkId)?.checkFailures, 1);

  const removed = update(receiving, { type: "remove", linkId }).state;
  assert.deepEqual(update(removed, again).effects, [
    { type: "refuse", linkId, attempt: A, reason: "unknown" },
  ]);

  const checked = withChecked();
  let locked = checked.state;
  for (let i = 0; i < CHECK_ATTEMPTS; i++) {
    locked = run(locked, joined(checked.linkId, `${A}${i}`), {
      type: "timeout",
      linkId: checked.linkId,
    }).state;
  }
  assert.deepEqual(update(locked, joined(checked.linkId, A)).effects, [
    { type: "refuse", linkId: checked.linkId, attempt: A, reason: "used" },
  ]);
});

test("a join again under a refused relay restarts with only STUN URLs, and a relay path ends it unless the sender allows one", () => {
  const mixed = {
    urls: ["stun:127.0.0.1:3478", "turn:127.0.0.1:3478?transport=udp"],
    username: "1700000000",
    credential: "hmac",
  };
  const stun = [{ urls: ["stun:127.0.0.1:3478"] }];
  // [the first join's relay, then the server's `turn` and the sender's checkbox at the join again]
  for (const [first, turn, allowRelay] of [
    [false, false, true],
    [false, true, false],
    [true, true, false],
    [true, false, true],
  ] as const) {
    const { state: s0, linkId } = withRecipient();
    const { state } = run(s0, joined(linkId, A, first), { type: "channel-open", linkId });
    const result = update(state, {
      type: "joined",
      linkId,
      attempt: A,
      iceServers: [mixed, ...TURN],
      turn,
      allowRelay,
    });
    const label = `${first} ${turn} ${allowRelay}`;
    assert.deepEqual(result.effects, [{ type: "restart", linkId, iceServers: stun }], label);
    assert.deepEqual(
      findRecipient(result.state, linkId),
      { ...findRecipient(state, linkId), relayAllowed: allowRelay, turn: false },
      label,
    );
    const relayed = update(result.state, { type: "path", linkId, attempt: A, path: "relay" });
    if (allowRelay) {
      assert.deepEqual(relayed.effects, [], label);
      continue;
    }
    // It never stalled, so it shows as a failed connection, not a refused relay (decision 0036).
    assert.equal(findRecipient(relayed.state, linkId)?.noConnect, true, label);
    assert.deepEqual(relayed.effects, [
      { type: "refuse", linkId, attempt: A, reason: "drop" },
      { type: "close", linkId },
    ]);
  }
  // The sender allows the relay by the time the recipient joins again: the peer decides what it uses.
  const { state: s0, linkId } = withRecipient();
  const { state } = run(s0, joined(linkId, A, false), { type: "channel-open", linkId });
  const allowed = update(state, {
    type: "joined",
    linkId,
    attempt: A,
    iceServers: TURN,
    turn: true,
    allowRelay: true,
  });
  assert.deepEqual(allowed.effects, [{ type: "restart", linkId, iceServers: TURN }]);
  assert.equal(findRecipient(allowed.state, linkId)?.turn, true);
});

test("a join for a link ID not on the list is refused as unknown", () => {
  const { state } = withRecipient();
  const stranger = createLink(ORIGIN).linkId;
  const result = update(state, joined(stranger, A));
  assert.equal(result.state, state);
  assert.deepEqual(result.effects, [
    { type: "refuse", linkId: stranger, attempt: A, reason: "unknown" },
  ]);
});

test("a drop before delivery returns the recipient to waiting and frees the link", () => {
  for (const reached of ["connecting", "offered", "receiving"] as const) {
    const { state: s0, linkId } = withRecipient();
    const steps: SenderAction[] = [
      joined(linkId, A),
      { type: "channel-open", linkId },
      { type: "accepted", linkId },
      { type: "progress", linkId, bytesSent: 1 << 20 },
    ];
    const count = { connecting: 1, offered: 2, receiving: 4 }[reached];
    const { state } = run(s0, ...steps.slice(0, count));
    assert.equal(statusOf(state, linkId), reached);

    const dropped = update(state, { type: "dropped", linkId });
    assert.deepEqual(findRecipient(dropped.state, linkId), {
      ...findRecipient(s0, linkId),
      status: "waiting",
      bytesSent: 0,
      ended: A,
      ...(reached === "connecting" && { noConnect: true }),
      ...(reached === "receiving" && { error: INTERRUPTED, unsure: true }),
    });
    assert.deepEqual(
      dropped.effects,
      [
        { type: "refuse", linkId, attempt: A, reason: "drop" },
        { type: "close", linkId },
      ],
      "the server unbinds a joiner that may still be connected",
    );

    const again = update(dropped.state, joined(linkId, B));
    assert.equal(findRecipient(again.state, linkId)?.error, undefined);
    assert.equal(statusOf(again.state, linkId), "connecting", "the same link starts over");
    assert.deepEqual(again.effects, [{ type: "start", linkId, attempt: B, iceServers: [] }]);
  }
});

test("a drop or timeout refuses the attempt that started the connection, not a later joiner", () => {
  const { state: s0, linkId } = withRecipient();
  const connecting = run(s0, joined(linkId, A)).state;
  assert.equal(findRecipient(connecting, linkId)?.attempt, A);
  // B joins while A is still on: B is refused with its own attempt, A stays stored.
  const busy = update(connecting, joined(linkId, B));
  assert.deepEqual(busy.effects, [{ type: "refuse", linkId, attempt: B, reason: "busy" }]);
  assert.equal(findRecipient(busy.state, linkId)?.attempt, A);
  // A late drop of A refuses A, so the server leaves whoever joined since alone.
  for (const type of ["dropped", "timeout"] as const) {
    const ended = update(busy.state, { type, linkId });
    assert.deepEqual(ended.effects, [
      { type: "refuse", linkId, attempt: A, reason: "drop" },
      { type: "close", linkId },
    ]);
    assert.equal(findRecipient(ended.state, linkId)?.attempt, undefined, type);
  }
  // Once A was dropped, B's join starts a connection that stores B.
  const dropped = update(busy.state, { type: "dropped", linkId }).state;
  const next = run(dropped, joined(linkId, B), { type: "dropped", linkId });
  assert.deepEqual(next.effects, [
    { type: "start", linkId, attempt: B, iceServers: [] },
    { type: "refuse", linkId, attempt: B, reason: "drop" },
    { type: "close", linkId },
  ]);
});

test("a channel that does not open in time is dropped and its joiner refused", () => {
  assert.equal(SETUP_TIMEOUT_MS, 20_000);
  const { state: s0, linkId } = withRecipient();
  const connecting = run(s0, joined(linkId, A)).state;
  const result = update(connecting, { type: "timeout", linkId });
  assert.deepEqual(findRecipient(result.state, linkId), {
    ...findRecipient(s0, linkId),
    ended: A,
    noConnect: true,
  });
  assert.deepEqual(result.effects, [
    { type: "refuse", linkId, attempt: A, reason: "drop" },
    { type: "close", linkId },
  ]);

  const again = update(result.state, joined(linkId, B));
  assert.equal(statusOf(again.state, linkId), "connecting", "the real recipient can join");
  assert.deepEqual(again.effects, [{ type: "start", linkId, attempt: B, iceServers: [] }]);
});

test("a timeout after the channel opened is ignored", () => {
  const { state: s0, linkId } = withRecipient();
  const offered = run(s0, joined(linkId, A), { type: "channel-open", linkId }).state;
  const receiving = run(offered, { type: "accepted", linkId }).state;
  const delivered = run(receiving, { type: "receipt", linkId, match: true }).state;
  for (const state of [s0, offered, receiving, delivered]) {
    const result = update(state, { type: "timeout", linkId });
    assert.equal(result.state, state);
    assert.deepEqual(result.effects, []);
  }
});

test("left while connecting returns the recipient to waiting", () => {
  const { state: s0, linkId } = withRecipient();
  const { state } = run(s0, joined(linkId, A));
  const result = update(state, { type: "left", linkId });
  assert.deepEqual(findRecipient(result.state, linkId), {
    ...findRecipient(s0, linkId),
    ended: A,
    noConnect: true,
  });
  assert.deepEqual(result.effects, [{ type: "close", linkId }]);
});

test("server-lost resets connecting recipients without blaming the relay", () => {
  const a = withRecipient("Anna");
  const b = withRecipient("Erik");
  const c = withRecipient("Mia");
  const d = withRecipient("Olle");
  let state = initialSenderState;
  state = run(state, { type: "add", link: a.link, name: "Anna" }).state;
  state = run(state, { type: "add", link: b.link, name: "Erik" }).state;
  state = run(state, { type: "add", link: c.link, name: "Mia" }).state;
  state = run(state, { type: "add", link: d.link, name: "Olle" }).state;
  state = run(state, joined(a.linkId, A, false), joined(b.linkId, A), joined(c.linkId, A), {
    type: "channel-open",
    linkId: c.linkId,
  }).state;
  const offered = findRecipient(state, c.linkId);
  const result = update(state, { type: "server-lost" });
  for (const id of [a.linkId, b.linkId]) {
    const after = findRecipient(result.state, id);
    assert.equal(after?.status, "waiting");
    assert.equal(after?.noRelay, undefined);
  }
  assert.deepEqual(result.effects, [
    { type: "close", linkId: a.linkId },
    { type: "close", linkId: b.linkId },
  ]);
  assert.equal(findRecipient(result.state, c.linkId), offered);
  assert.equal(statusOf(result.state, d.linkId), "waiting");
  assert.equal(update(result.state, { type: "server-lost" }).state, result.state);
});

/** An emailed recipient whose server answered with a mark, so the server holds its email binding. */
function emailed(name: string) {
  const link = createLink(ORIGIN);
  const { state } = run(
    initialSenderState,
    { type: "add", link, name, email: `${name.toLowerCase()}@example.se` },
    { type: "email", linkId: link.linkId, status: "sent", mark: "m".repeat(22) },
  );
  return { link, recipient: findRecipient(state, link.linkId) as Recipient };
}

test("armedLinks names the hosted links whose current attempt a held token is for", () => {
  const a = createLink(ORIGIN);
  const b = createLink(ORIGIN);
  const c = createLink(ORIGIN);
  const { state } = run(
    initialSenderState,
    { type: "add", link: a, name: "Anna" },
    { type: "add", link: b, name: "Erik" },
    { type: "add", link: c, name: "Mia" },
    joined(a.linkId, A),
    { type: "channel-open", linkId: a.linkId },
    joined(b.linkId, B),
    { type: "channel-open", linkId: b.linkId },
  );
  const tokens = new Map([
    [a.linkId, { attempt: A }],
    // A token for another attempt than the current one, and one for a link without an attempt.
    [b.linkId, { attempt: A }],
    [c.linkId, { attempt: A }],
    [createLink(ORIGIN).linkId, { attempt: A }],
  ]);
  assert.deepEqual(armedLinks(state, tokens), [a.linkId]);
  assert.deepEqual(armedLinks(state, new Map()), []);
  // Delivery keeps the attempt, so the server may still hold it; an unbound link is not hosted.
  const delivered = run(
    state,
    { type: "accepted", linkId: a.linkId },
    { type: "receipt", linkId: a.linkId, match: true },
  ).state;
  assert.deepEqual(armedLinks(delivered, tokens), [a.linkId]);
  const unbound = {
    recipients: state.recipients.map((r) =>
      r.linkId === a.linkId ? { ...r, unbound: true as const } : r,
    ),
  };
  assert.deepEqual(armedLinks(unbound, tokens), []);
});

test("server-lost leaves an armed recipient as it is, and resume-refused then does what it would have", () => {
  const anna = emailed("Anna");
  const erik = emailed("Erik");
  let state: SenderState = {
    recipients: [
      { ...anna.recipient, status: "receiving", attempt: A, turn: true, bytesSent: 5 },
      { ...erik.recipient, status: "receiving", attempt: B, turn: true, bytesSent: 5 },
    ],
  };
  const lost = update(state, { type: "server-lost", armed: [anna.link.linkId] });
  assert.deepEqual(lost.effects, []);
  // The card shows no interruption while the next socket takes the attempt back.
  assert.equal(findRecipient(lost.state, anna.link.linkId), state.recipients[0]);
  assert.equal(findRecipient(lost.state, erik.link.linkId)?.unbound, true);
  assert.deepEqual(hostedLinks(lost.state), [anna.link.linkId]);
  // A takeover that succeeds changes nothing more; a refused one unbinds the link.
  state = lost.state;
  const refused = update(state, { type: "resume-refused", linkId: anna.link.linkId });
  assert.deepEqual(refused.effects, []);
  const after = findRecipient(refused.state, anna.link.linkId);
  assert.equal(after?.unbound, true);
  assert.equal(after?.status, "receiving");
  assert.equal(after?.error, undefined);
  assert.deepEqual(hostedLinks(refused.state), []);
  // Once unbound, a second refusal changes nothing.
  assert.equal(
    update(refused.state, { type: "resume-refused", linkId: anna.link.linkId }).state,
    refused.state,
  );
});

test("resume-refused sends a connecting recipient back to waiting and closes it, as server-lost does", () => {
  const { state: s0, linkId } = withRecipient();
  const connecting = run(s0, joined(linkId, A)).state;
  const kept = update(connecting, { type: "server-lost", armed: [linkId] });
  assert.equal(kept.state, connecting);
  assert.deepEqual(kept.effects, []);
  const refused = update(connecting, { type: "resume-refused", linkId });
  assert.deepEqual(refused, update(connecting, { type: "server-lost" }));
  assert.equal(statusOf(refused.state, linkId), "waiting");
  assert.deepEqual(refused.effects, [{ type: "close", linkId }]);
});

test("left once the channel is open is ignored; a receipt after it still delivers", () => {
  const { state: s0, linkId } = withRecipient();
  const offered = run(s0, joined(linkId, A), { type: "channel-open", linkId }).state;
  const leftOffered = update(offered, { type: "left", linkId });
  assert.equal(leftOffered.state, offered);
  assert.deepEqual(leftOffered.effects, []);

  const receiving = run(offered, { type: "accepted", linkId }).state;
  const leftReceiving = update(receiving, { type: "left", linkId });
  assert.equal(leftReceiving.state, receiving);
  assert.deepEqual(leftReceiving.effects, []);

  const delivered = update(leftReceiving.state, { type: "receipt", linkId, match: true });
  assert.equal(statusOf(delivered.state, linkId), "delivered");
  assert.deepEqual(delivered.effects, [{ type: "close", linkId }]);

  // A decline that arrives after `left` still counts too.
  const declined = update(leftOffered.state, { type: "declined", linkId });
  assert.equal(statusOf(declined.state, linkId), "declined");
});

test("a decline marks the recipient declined and the next join retries", () => {
  const { state: s0, linkId } = withRecipient();
  const { state } = run(s0, joined(linkId, A), { type: "channel-open", linkId });
  const result = update(state, { type: "declined", linkId });
  assert.equal(statusOf(result.state, linkId), "declined");
  assert.deepEqual(result.effects, [{ type: "close", linkId }]);

  const retry = update(result.state, joined(linkId, B));
  assert.equal(statusOf(retry.state, linkId), "connecting");
  assert.deepEqual(retry.effects, [{ type: "start", linkId, attempt: B, iceServers: [] }]);
});

test("a decline while receiving on a request link fails and locks it", () => {
  const link = createLink(ORIGIN);
  const { linkId } = link;
  const { state } = run(
    initialSenderState,
    { type: "add", link, name: "", jobKey: "key" },
    joined(linkId, A),
    { type: "channel-open", linkId },
    { type: "accepted", linkId },
    { type: "progress", linkId, bytesSent: 10 },
  );
  const stopped = update(state, { type: "declined", linkId });
  const recipient = findRecipient(stopped.state, linkId);
  assert.equal(recipient?.status, "failed");
  assert.equal(recipient?.error, TOO_SLOW);
  assert.equal(recipient?.bytesSent, 0);
  assert.deepEqual(stopped.effects, [{ type: "close", linkId }]);
  assert.deepEqual(hostedLinks(stopped.state), []);

  const late = update(stopped.state, joined(linkId, B));
  assert.equal(late.state, stopped.state);
  assert.deepEqual(late.effects, [{ type: "refuse", linkId, attempt: B, reason: "used" }]);
});

test("closed fails and locks a connecting request link, and nothing else", () => {
  const link = createLink(ORIGIN);
  const { linkId } = link;
  const add = { type: "add", link, name: "", jobKey: "key" } as const;
  const { state } = run(initialSenderState, add, joined(linkId, A));
  const closed = update(state, { type: "closed", linkId });
  const recipient = findRecipient(closed.state, linkId);
  assert.equal(recipient?.status, "failed");
  assert.equal(recipient?.error, LINK_CLOSED);
  assert.deepEqual(closed.effects, [{ type: "close", linkId }]);
  assert.deepEqual(hostedLinks(closed.state), []);

  const has = update(state, { type: "closed", linkId, has: true });
  assert.equal(findRecipient(has.state, linkId)?.status, "delivered");
  assert.equal(findRecipient(has.state, linkId)?.error, undefined);
  assert.deepEqual(has.effects, closed.effects);
  assert.deepEqual(hostedLinks(has.state), []);

  const offered = update(state, { type: "channel-open", linkId }).state;
  assert.equal(update(offered, { type: "closed", linkId }).state, offered);
  const own = withRecipient();
  const connecting = update(own.state, joined(own.linkId, A)).state;
  assert.equal(update(connecting, { type: "closed", linkId: own.linkId }).state, connecting);
});

test("a file may have arrived only once an attempt that sent its END was lost, and then it stays so", () => {
  const { state: s0, linkId } = withRecipient();
  const receiving = (attempt: string): SenderAction[] => [
    joined(linkId, attempt),
    { type: "channel-open", linkId },
    { type: "accepted", linkId },
    { type: "progress", linkId, bytesSent: 7 },
  ];
  const endSent: SenderAction = { type: "end-sent", linkId };
  const dropped: SenderAction = { type: "dropped", linkId };
  const unconfirmed = (...actions: SenderAction[]) =>
    findRecipient(run(s0, ...actions).state, linkId)?.unconfirmed;

  assert.equal(unconfirmed(...receiving(A), dropped), undefined, "END never went out");
  assert.equal(unconfirmed(...receiving(A), endSent), undefined, "not lost yet");
  assert.equal(unconfirmed(...receiving(A), endSent, { type: "declined", linkId }), undefined);
  const lost = [...receiving(A), endSent, dropped];
  assert.equal(unconfirmed(...lost), true);
  assert.equal(unconfirmed(...lost, ...receiving(B), dropped), true, "lost before END after it");
  assert.equal(unconfirmed(...receiving(A), dropped, ...receiving(B), dropped), undefined);
});

test("a decline while receiving on a recipient link is a decline, and the link stays hosted", () => {
  const { state: s0, linkId } = withRecipient();
  const { state } = run(
    s0,
    joined(linkId, A),
    { type: "channel-open", linkId },
    { type: "accepted", linkId },
  );
  const stopped = update(state, { type: "declined", linkId });
  assert.equal(statusOf(stopped.state, linkId), "declined");
  assert.deepEqual(stopped.effects, [{ type: "close", linkId }]);
  assert.deepEqual(hostedLinks(stopped.state), [linkId]);
});

test("a mismatching receipt fails the transfer and the next join retries", () => {
  const { state: s0, linkId } = withRecipient();
  const { state } = run(
    s0,
    joined(linkId, A),
    { type: "channel-open", linkId },
    { type: "accepted", linkId },
    { type: "progress", linkId, bytesSent: 100 },
  );
  const failed = update(state, { type: "receipt", linkId, match: false });
  const recipient = findRecipient(failed.state, linkId);
  assert.equal(recipient?.status, "failed");
  assert.equal(recipient?.error, CHECKSUM_MISMATCH);
  assert.equal(recipient?.bytesSent, 0);
  assert.deepEqual(failed.effects, [{ type: "close", linkId }]);

  const retry = update(failed.state, joined(linkId, B));
  const retried = findRecipient(retry.state, linkId);
  assert.equal(retried?.status, "connecting");
  assert.equal(retried && "error" in retried, false, "error cleared");
  assert.deepEqual(retry.effects, [{ type: "start", linkId, attempt: B, iceServers: [] }]);
});

test("unsendable fails a connecting recipient, frees the link and the next join retries", () => {
  const { state: s0, linkId } = withRecipient();
  const original = findRecipient(s0, linkId);
  const connecting = update(s0, joined(linkId, A, false)).state;
  const failed = update(connecting, { type: "unsendable", linkId });
  assert.deepEqual(findRecipient(failed.state, linkId), {
    ...original,
    status: "failed",
    bytesSent: 0,
    ended: A,
    error: TOO_SMALL_FOR_TEXT,
  });
  assert.deepEqual(failed.effects, [
    { type: "refuse", linkId, attempt: A, reason: "drop" },
    { type: "close", linkId },
  ]);

  const offered = update(connecting, { type: "channel-open", linkId }).state;
  const late = update(offered, { type: "unsendable", linkId });
  assert.equal(late.state, offered);
  assert.deepEqual(late.effects, []);

  const retry = update(failed.state, joined(linkId, B));
  const retried = findRecipient(retry.state, linkId);
  assert.equal(retried?.status, "connecting");
  assert.equal(retried?.error, undefined);
  assert.deepEqual(retry.effects, [{ type: "start", linkId, attempt: B, iceServers: [] }]);
});

test("events that do not fit the current status are ignored", () => {
  const { state: waiting, linkId } = withRecipient();
  const outOfPlace: Exclude<
    SenderAction,
    { type: "add" | "server-lost" | "reset" | "grants-refused" | "file-lost" }
  >[] = [
    { type: "channel-open", linkId },
    { type: "accepted", linkId },
    { type: "progress", linkId, bytesSent: 10 },
    { type: "receipt", linkId, match: true },
    { type: "dropped", linkId },
    { type: "left", linkId },
    { type: "timeout", linkId },
    { type: "declined", linkId },
    { type: "unsendable", linkId },
    { type: "outdated", linkId, older: "sender" },
    { type: "resume-refused", linkId },
  ];
  for (const action of outOfPlace) {
    const result = update(waiting, action);
    assert.equal(result.state, waiting, action.type);
    assert.deepEqual(result.effects, [], action.type);
  }

  const connecting = update(waiting, joined(linkId, A)).state;
  for (const action of [
    { type: "accepted", linkId },
    { type: "declined", linkId },
    { type: "receipt", linkId, match: true },
  ] satisfies SenderAction[]) {
    assert.equal(update(connecting, action).state, connecting, action.type);
  }

  const stranger = createLink(ORIGIN).linkId;
  for (const action of outOfPlace) {
    const result = update(waiting, { ...action, linkId: stranger });
    assert.equal(result.state, waiting);
    assert.deepEqual(result.effects, []);
  }
});

test("path records the current attempt's path through offered, receiving and delivered", () => {
  const { state: s0, linkId } = withRecipient();
  const steps: SenderAction[] = [
    { type: "joined", linkId, attempt: A, iceServers: TURN, turn: true, allowRelay: true },
    { type: "channel-open", linkId },
    { type: "accepted", linkId },
    { type: "receipt", linkId, match: true },
  ];
  let state = s0;
  for (const [i, step] of steps.entries()) {
    state = update(state, step).state;
    if (i === 0) {
      continue;
    }
    const result = update(state, { type: "path", linkId, attempt: A, path: "relay" });
    assert.equal(findRecipient(result.state, linkId)?.path, "relay", `after ${step.type}`);
    assert.equal(statusOf(result.state, linkId), statusOf(state, linkId), `after ${step.type}`);
    assert.deepEqual(result.effects, []);
  }

  const delivered = run(
    s0,
    ...steps.slice(0, 2),
    { type: "path", linkId, attempt: A, path: "direct" },
    ...steps.slice(2),
  ).state;
  assert.equal(statusOf(delivered, linkId), "delivered");
  assert.equal(findRecipient(delivered, linkId)?.path, "direct", "delivery keeps the path");
});

test("an unknown path clears the route, in any status", () => {
  const { state: s0, linkId } = withRecipient();
  let state = run(
    s0,
    joined(linkId, A),
    { type: "channel-open", linkId },
    { type: "path", linkId, attempt: A, path: "direct" },
  ).state;
  for (const step of [undefined, { type: "accepted", linkId }] satisfies (
    | SenderAction
    | undefined
  )[]) {
    state = step ? update(state, step).state : state;
    const { state: next, effects } = update(state, {
      type: "path",
      linkId,
      attempt: A,
      path: undefined,
    });
    const recipient = findRecipient(next, linkId);
    assert.equal(recipient && "path" in recipient, false);
    assert.equal(recipient?.status, step ? "receiving" : "offered");
    assert.deepEqual(effects, []);
  }
});

test("once the relay carried a part of a link's files, only an attempt that starts over can say direct", () => {
  const { state: s0, linkId } = withRecipient();
  const path = (attempt: string, way: OpenPath | undefined): SenderAction => ({
    type: "path",
    linkId,
    attempt,
    path: way,
  });
  const open = (attempt: string, way: OpenPath): SenderAction[] => [
    joined(linkId, attempt),
    { type: "channel-open", linkId },
    path(attempt, way),
  ];
  const shown = (state: SenderState) => findRecipient(state, linkId)?.path;

  // Before the recipient took it, the route is only the connection's.
  const offered = run(s0, ...open(A, "relay"), path(A, "direct")).state;
  assert.equal(shown(offered), "direct");
  assert.equal(shown(run(offered, { type: "accepted", linkId }).state), "direct");

  for (const start of ["relay", "direct"] as const) {
    let state = run(s0, ...open(A, start), { type: "accepted", linkId }).state;
    state = run(state, path(A, "relay"), path(A, "direct")).state;
    assert.equal(shown(state), "relay", `after ${start}`);
    assert.equal(shown(run(state, path(A, undefined)).state), "relay");
    const delivered = run(state, { type: "receipt", linkId, match: true }).state;
    assert.equal(shown(delivered), "relay", "delivery keeps it");

    // Dropped, then continued directly, twice: still the same transfer.
    for (const attempt of [B, A]) {
      state = run(state, { type: "dropped", linkId }, ...open(attempt, "direct")).state;
      assert.equal(shown(state), "relay", "it may continue the relayed part");
      state = run(state, { type: "accepted", linkId, resumed: true }).state;
      assert.equal(shown(state), "relay");
    }
    // The same file from its beginning is a new transfer.
    const over = run(state, { type: "dropped", linkId }, ...open(B, "direct"), {
      type: "accepted",
      linkId,
    }).state;
    assert.equal(shown(over), "direct");
    assert.equal(shown(run(over, path(B, "stun")).state), "stun");
    assert.equal(shown(run(over, path(B, "relay"), path(B, "stun")).state), "relay");
    // Another tab may still hold the relayed part, and continue it next.
    const other = run(over, { type: "dropped", linkId }, ...open(A, "direct")).state;
    assert.equal(shown(other), "relay");
    assert.equal(shown(run(other, { type: "accepted", linkId, resumed: true }).state), "relay");
  }
});

test("a delivery went straight only when every part any attempt took is known to have gone directly", () => {
  const { state: s0, linkId } = withRecipient();
  const path = (attempt: string, way: OpenPath | undefined): SenderAction => ({
    type: "path",
    linkId,
    attempt,
    path: way,
  });
  const taken = (attempt: string, resumed = false): SenderAction[] => [
    joined(linkId, attempt),
    { type: "channel-open", linkId },
    { type: "accepted", linkId, resumed },
  ];
  const drop: SenderAction = { type: "dropped", linkId };
  const receipt: SenderAction = { type: "receipt", linkId, match: true };
  const cases: Array<[string, boolean, SenderAction[]]> = [
    ["direct", true, [...taken(A), path(A, "direct")]],
    ["over a public address", true, [...taken(A), path(A, "stun")]],
    ["the relay", false, [...taken(A), path(A, "relay")]],
    ["the relay for a part", false, [...taken(A), path(A, "relay"), path(A, "direct")]],
    ["never read", false, taken(A)],
    ["unknown", false, [...taken(A), path(A, undefined)]],
    ["unknown for a part", false, [...taken(A), path(A, undefined), path(A, "direct")]],
    [
      "unknown before it was taken",
      true,
      [
        ...taken(A).slice(0, 2),
        path(A, undefined),
        path(A, "direct"),
        { type: "accepted", linkId },
      ],
    ],
    [
      "unknown when it was taken",
      false,
      [
        ...taken(A).slice(0, 2),
        path(A, undefined),
        { type: "accepted", linkId },
        path(A, "direct"),
      ],
    ],
    [
      "direct on both attempts",
      true,
      [...taken(A), path(A, "direct"), drop, ...taken(B, true), path(B, "direct")],
    ],
    [
      "unread on the attempt it continues",
      false,
      [...taken(A), drop, ...taken(B, true), path(B, "direct")],
    ],
    [
      "unknown on the attempt it continues",
      false,
      [...taken(A), path(A, undefined), drop, ...taken(B, true), path(B, "direct")],
    ],
    [
      "a refused relay on the attempt it continues",
      false,
      [
        joined(linkId, A, false),
        ...taken(A).slice(1),
        path(A, "direct"),
        path(A, "relay"),
        ...taken(B, true),
        path(B, "direct"),
      ],
    ],
    [
      "the relay on an attempt before it started over",
      false,
      [...taken(A), path(A, "relay"), drop, ...taken(B), path(B, "direct")],
    ],
    [
      "the relay for a whole copy that arrived damaged",
      false,
      [
        ...taken(A),
        path(A, "relay"),
        { type: "receipt", linkId, match: false },
        ...taken(B),
        path(B, "direct"),
      ],
    ],
    [
      "unknown on an attempt before it started over",
      false,
      [...taken(A), path(A, undefined), drop, ...taken(B), path(B, "direct")],
    ],
    [
      "the relay and unknown on attempts that nobody took",
      true,
      [
        ...taken(A).slice(0, 2),
        path(A, "relay"),
        drop,
        ...taken(B).slice(0, 2),
        path(B, undefined),
        { type: "declined", linkId },
        ...taken(C),
        path(C, "direct"),
      ],
    ],
  ];
  for (const [name, expected, steps] of cases) {
    const receiving = run(s0, ...steps).state;
    const before = findRecipient(receiving, linkId);
    assert.equal(before && wentStraight(before), false, `${name}: not delivered yet`);
    const after = findRecipient(run(receiving, receipt).state, linkId);
    assert.equal(after?.status, "delivered", name);
    assert.equal(after && wentStraight(after), expected, name);
  }
});

test("the route read at the receipt counts for the delivery, and ends no attempt under a refused relay", () => {
  const { state: s0, linkId } = withRecipient();
  const taken = (attempt: string, turn = true): SenderAction[] => [
    joined(linkId, attempt, turn),
    { type: "channel-open", linkId },
    { type: "path", linkId, attempt, path: "direct" },
    { type: "accepted", linkId },
  ];
  const receipt = (path: OpenPath | undefined, match = true): SenderAction => ({
    type: "receipt",
    linkId,
    match,
    path,
  });
  const after = (...steps: SenderAction[]) => {
    const recipient = findRecipient(run(s0, ...steps).state, linkId);
    return recipient && [recipient.status, recipient.path, wentStraight(recipient)];
  };
  assert.deepEqual(after(...taken(A), receipt("direct")), ["delivered", "direct", true]);
  assert.deepEqual(after(...taken(A), receipt("relay")), ["delivered", "relay", false]);
  assert.deepEqual(after(...taken(A), receipt(undefined)), ["delivered", "direct", false]);
  assert.deepEqual(
    after(...taken(A).slice(0, 2), { type: "accepted", linkId }, receipt(undefined)),
    ["delivered", undefined, false],
  );
  assert.deepEqual(after(...taken(A, false), receipt("relay")), ["delivered", "relay", false]);
  const damaged = [...taken(A), receipt("relay", false), ...taken(B)];
  assert.deepEqual(after(...damaged, receipt("direct")), ["delivered", "direct", false]);
});

test("a path for another attempt is ignored", () => {
  const { state: s0, linkId } = withRecipient();
  const offered = run(s0, joined(linkId, B), { type: "channel-open", linkId }).state;
  const late = update(offered, { type: "path", linkId, attempt: A, path: "relay" });
  assert.equal(late.state, offered);
  assert.deepEqual(late.effects, []);

  for (const state of [s0, update(offered, { type: "declined", linkId }).state]) {
    const result = update(state, { type: "path", linkId, attempt: B, path: "relay" });
    assert.equal(result.state, state, "no attempt to match once reset");
  }
});

test("a drop, a decline or a failed receipt clears the path, so the next join starts without one", () => {
  const ends = ["dropped", "declined", "receipt"] as const;
  for (const end of ends) {
    const { state: s0, linkId } = withRecipient();
    const steps: SenderAction[] = [
      joined(linkId, A),
      { type: "channel-open", linkId },
      { type: "path", linkId, attempt: A, path: "stun" },
    ];
    if (end === "receipt") {
      steps.push({ type: "accepted", linkId });
    }
    const withPath = run(s0, ...steps).state;
    assert.equal(findRecipient(withPath, linkId)?.path, "stun", end);
    const action: SenderAction =
      end === "receipt" ? { type: end, linkId, match: false } : { type: end, linkId };
    const ended = update(withPath, action).state;
    const recipient = findRecipient(ended, linkId);
    assert.equal(recipient && "path" in recipient, false, `${end} clears the path`);

    const rejoined = findRecipient(update(ended, joined(linkId, B)).state, linkId);
    assert.equal(rejoined?.status, "connecting", end);
    assert.equal(rejoined && "path" in rejoined, false, `the join after ${end} has no path`);
  }
});

test("an attempt that stalled and ends while connecting under a refused relay marks the recipient noRelay", () => {
  for (const end of ["dropped", "timeout", "left"] as const) {
    const { state: s0, linkId } = withRecipient();
    const connecting = run(s0, joined(linkId, A, false), { type: "stalled", linkId }).state;
    assert.equal(findRecipient(connecting, linkId)?.turn, false, end);

    const ended = update(connecting, { type: end, linkId });
    assert.deepEqual(
      findRecipient(ended.state, linkId),
      { ...findRecipient(s0, linkId), ended: A, noRelay: true },
      end,
    );
    assert.deepEqual(
      ended.effects,
      end === "left"
        ? [{ type: "close", linkId }]
        : [
            { type: "refuse", linkId, attempt: A, reason: "drop" },
            { type: "close", linkId },
          ],
      end,
    );

    const rejoined = update(ended.state, {
      type: "joined",
      linkId,
      attempt: B,
      iceServers: TURN,
      turn: true,
      allowRelay: true,
    });
    const recipient = findRecipient(rejoined.state, linkId);
    assert.equal(recipient?.status, "connecting", end);
    assert.equal(recipient?.turn, true, end);
    assert.equal(recipient && "noRelay" in recipient, false, `the join after ${end} clears it`);
  }
});

test("an attempt that stalled without the relay its sender allowed marks the recipient noRelay", () => {
  const { state: s0, linkId } = withRecipient();
  const { state } = run(
    s0,
    { ...joined(linkId, A, false), allowRelay: true } as SenderAction,
    { type: "stalled", linkId },
    { type: "timeout", linkId },
  );
  assert.equal(findRecipient(state, linkId)?.noRelay, true);
});

test("noRelay is not set under an allowed relay, without a stall, or once the channel opened", () => {
  const cases: Array<{ turn: boolean; steps: Array<"stalled" | "channel-open" | "accepted"> }> = [
    { turn: true, steps: ["stalled"] },
    { turn: false, steps: [] },
    { turn: false, steps: ["stalled", "channel-open"] },
    { turn: false, steps: ["stalled", "channel-open", "accepted"] },
  ];
  for (const { turn, steps } of cases) {
    const { state: s0, linkId } = withRecipient();
    const { state } = run(s0, joined(linkId, A, turn), ...steps.map((type) => ({ type, linkId })));
    for (const end of ["dropped", "timeout", "left"] as const) {
      const recipient = findRecipient(update(state, { type: end, linkId }).state, linkId);
      assert.equal(recipient && "noRelay" in recipient, false, `${end} after ${steps}, ${turn}`);
    }
  }
});

test("an attempt that ends while connecting under an allowed relay marks the recipient noConnect", () => {
  for (const end of ["dropped", "timeout", "left"] as const) {
    const { state: s0, linkId } = withRecipient();
    const connecting = run(s0, joined(linkId, A, true)).state;
    const ended = update(connecting, { type: end, linkId }).state;
    assert.deepEqual(
      findRecipient(ended, linkId),
      { ...findRecipient(s0, linkId), ended: A, noConnect: true },
      end,
    );

    const recipient = findRecipient(update(ended, joined(linkId, B)).state, linkId);
    assert.equal(recipient?.status, "connecting", end);
    assert.equal(recipient && "noConnect" in recipient, false, `the join after ${end} clears it`);
  }
  // Not once the channel opened, and not when our own server dropped.
  const { state: s0, linkId } = withRecipient();
  const open = run(s0, joined(linkId, A, true), { type: "channel-open", linkId }).state;
  const dropped = findRecipient(update(open, { type: "dropped", linkId }).state, linkId);
  assert.equal(dropped && "noConnect" in dropped, false);
  const connecting = run(s0, joined(linkId, A, true)).state;
  const lost = findRecipient(update(connecting, { type: "server-lost" }).state, linkId);
  assert.equal(lost && "noConnect" in lost, false);
});

test("a joiner whose first signal didn't open marks the recipient badLink until the next join", () => {
  const { state: s0, linkId } = withRecipient();
  const connecting = run(s0, joined(linkId, A, true)).state;
  const ended = update(connecting, { type: "dropped", linkId, unreadable: true });
  assert.deepEqual(findRecipient(ended.state, linkId), {
    ...findRecipient(s0, linkId),
    ended: A,
    noConnect: true,
    badLink: true,
  });
  assert.deepEqual(ended.effects[0], { type: "refuse", linkId, attempt: A, reason: "drop" });
  const next = findRecipient(update(ended.state, joined(linkId, B)).state, linkId);
  assert.equal(next && "badLink" in next, false);

  // The fifth failed check ends the link, so the card doesn't ask to send it again.
  let { state, linkId: id } = withChecked();
  for (let i = 0; i < CHECK_ATTEMPTS; i++) {
    state = run(state, joined(id, `${i}`.repeat(22), true)).state;
    state = update(state, { type: "dropped", linkId: id, unreadable: true }).state;
  }
  assert.equal(findRecipient(state, id)?.locked, true);
  assert.equal("badLink" in (findRecipient(state, id) ?? {}), false);
});

test("a busy join keeps the relay choice of the attempt in progress", () => {
  const { state: s0, linkId } = withRecipient();
  const { state, effects } = run(s0, joined(linkId, A, false), {
    type: "joined",
    linkId,
    attempt: B,
    iceServers: TURN,
    turn: true,
    allowRelay: true,
  });
  assert.deepEqual(effects.at(-1), { type: "refuse", linkId, attempt: B, reason: "busy" });
  assert.equal(findRecipient(state, linkId)?.turn, false);
  const ended = run(state, { type: "stalled", linkId }, { type: "timeout", linkId }).state;
  assert.equal(findRecipient(ended, linkId)?.noRelay, true);
});

test("a relay path under a refused relay after everything went out leaves that it may have arrived", () => {
  const { state: s0, linkId } = withRecipient();
  const sent = ["channel-open", "accepted", "end-sent"] as const;
  const { state } = run(s0, joined(linkId, A, false), ...sent.map((type) => ({ type, linkId })), {
    type: "path",
    linkId,
    attempt: A,
    path: "relay",
  });
  assert.equal(statusOf(state, linkId), "waiting");
  assert.equal(findRecipient(state, linkId)?.unconfirmed, true);
});

test("a relay path under a refused relay ends the attempt like a timeout", () => {
  for (const steps of [["channel-open"], ["channel-open", "accepted"]] as const) {
    const { state: s0, linkId } = withRecipient();
    const { state } = run(s0, joined(linkId, A, false), ...steps.map((type) => ({ type, linkId })));
    const result = update(state, { type: "path", linkId, attempt: A, path: "relay" });
    assert.deepEqual(
      findRecipient(result.state, linkId),
      {
        ...findRecipient(s0, linkId),
        ended: A,
        noConnect: true,
        ...(steps.length === 2 && { unsure: true }),
      },
      `after ${steps}`,
    );
    assert.deepEqual(result.effects, [
      { type: "refuse", linkId, attempt: A, reason: "drop" },
      { type: "close", linkId },
    ]);
  }
  // It blames the refused relay only if the attempt stalled first.
  const { state: s0, linkId } = withRecipient();
  const { state } = run(
    s0,
    joined(linkId, A, false),
    { type: "stalled", linkId },
    { type: "channel-open", linkId },
    { type: "path", linkId, attempt: A, path: "relay" },
  );
  assert.deepEqual(findRecipient(state, linkId), {
    ...findRecipient(s0, linkId),
    ended: A,
    noRelay: true,
  });
});

test("a relay path only records the path when the relay was allowed or the file delivered", () => {
  const { state: s0, linkId } = withRecipient();
  const offered = (turn: boolean) =>
    run(s0, joined(linkId, A, turn), { type: "channel-open", linkId }).state;

  const allowed = update(offered(true), { type: "path", linkId, attempt: A, path: "relay" });
  assert.equal(findRecipient(allowed.state, linkId)?.path, "relay");
  assert.equal(statusOf(allowed.state, linkId), "offered");
  assert.deepEqual(allowed.effects, []);

  for (const path of ["direct", "stun"] as const) {
    const result = update(offered(false), { type: "path", linkId, attempt: A, path });
    assert.equal(findRecipient(result.state, linkId)?.path, path);
    assert.equal(statusOf(result.state, linkId), "offered");
    assert.deepEqual(result.effects, []);
  }

  const delivered = run(
    offered(false),
    { type: "accepted", linkId },
    { type: "receipt", linkId, match: true },
  ).state;
  const late = update(delivered, { type: "path", linkId, attempt: A, path: "relay" });
  assert.equal(statusOf(late.state, linkId), "delivered");
  assert.equal(findRecipient(late.state, linkId)?.path, "relay");
  assert.deepEqual(late.effects, []);

  const stale = update(offered(false), { type: "path", linkId, attempt: B, path: "relay" });
  assert.equal(statusOf(stale.state, linkId), "offered");
  assert.deepEqual(stale.effects, []);
});

test("refusesRelay is true only for a relay path on the active attempt that refused it", () => {
  const { state: s0, linkId } = withRecipient();
  const offered = (turn: boolean) => {
    const found = findRecipient(
      run(s0, joined(linkId, A, turn), { type: "channel-open", linkId }).state,
      linkId,
    );
    assert.ok(found);
    return found;
  };
  const refused = offered(false);
  assert.equal(refusesRelay(refused, A, "relay"), true);
  assert.equal(refusesRelay(refused, A, "direct"), false);
  assert.equal(refusesRelay(refused, A, "stun"), false);
  assert.equal(refusesRelay(offered(true), A, "relay"), false, "relay allowed");
  assert.equal(refusesRelay(refused, B, "relay"), false, "stale attempt");

  const delivered = findRecipient(
    run(
      s0,
      joined(linkId, A, false),
      { type: "channel-open", linkId },
      { type: "accepted", linkId },
      { type: "receipt", linkId, match: true },
    ).state,
    linkId,
  );
  assert.ok(delivered);
  assert.equal(delivered.turn, false);
  assert.equal(refusesRelay(delivered, A, "relay"), false, "delivered");
});

test("remove drops a recipient and closes its connection if active", () => {
  const { state: s0, linkId } = withRecipient();
  const idle = update(s0, { type: "remove", linkId });
  assert.deepEqual(idle.state.recipients, []);
  assert.deepEqual(idle.effects, []);

  const active = update(update(s0, joined(linkId, A)).state, {
    type: "remove",
    linkId,
  });
  assert.deepEqual(active.state.recipients, []);
  assert.deepEqual(active.effects, [{ type: "close", linkId }]);

  const afterRemove = update(idle.state, joined(linkId, A));
  assert.deepEqual(afterRemove.effects, [
    { type: "refuse", linkId, attempt: A, reason: "unknown" },
  ]);
});

test("reset empties the list and closes only the active connections", () => {
  const { state: s0, linkId } = withRecipient();
  const other = createLink(ORIGIN);
  const two = update(update(s0, joined(linkId, A)).state, {
    type: "add",
    link: other,
    name: "Bo",
  }).state;
  const reset = update(two, { type: "reset" });
  assert.deepEqual(reset.state.recipients, []);
  assert.deepEqual(reset.effects, [{ type: "close", linkId }]);
  assert.deepEqual(hostedLinks(reset.state), []);

  const empty = update(reset.state, { type: "reset" });
  assert.equal(empty.state, reset.state);
  assert.deepEqual(empty.effects, []);

  const afterReset = update(reset.state, joined(linkId, B));
  assert.deepEqual(afterReset.effects, [{ type: "refuse", linkId, attempt: B, reason: "unknown" }]);
});

test("hostedLinks lists every recipient, delivered ones included", () => {
  const a = createLink(ORIGIN);
  const b = createLink(ORIGIN);
  const { state } = run(
    initialSenderState,
    { type: "add", link: a, name: "Anna" },
    { type: "add", link: b, name: "Erik" },
    joined(a.linkId, A),
    { type: "channel-open", linkId: a.linkId },
    { type: "accepted", linkId: a.linkId },
    { type: "receipt", linkId: a.linkId, match: true },
  );
  assert.equal(statusOf(state, a.linkId), "delivered");
  assert.deepEqual(hostedLinks(state), [a.linkId, b.linkId]);
  assert.deepEqual(hostedLinks(initialSenderState), []);
});

test("effects never contain a recipient name or secret", () => {
  const name = `Anna-${crypto.randomUUID()}`;
  const link = createLink(ORIGIN);
  const { linkId } = link;
  const stranger = createLink(ORIGIN).linkId;
  const { effects } = run(
    initialSenderState,
    { type: "add", link, name },
    joined(stranger, A),
    joined(linkId, A),
    joined(linkId, A),
    { type: "channel-open", linkId },
    { type: "declined", linkId },
    joined(linkId, A),
    joined(linkId, B),
    { type: "channel-open", linkId },
    { type: "accepted", linkId },
    { type: "dropped", linkId },
    joined(linkId, `${A}1`, false),
    { type: "turn-up", linkId, attempt: `${A}1` },
    { type: "stalled", linkId },
    { type: "allow", linkId },
    joined(linkId, `${A}4`),
    { type: "unsendable", linkId },
    joined(linkId, `${A}2`),
    { type: "channel-open", linkId },
    { type: "accepted", linkId },
    { type: "receipt", linkId, match: false },
    joined(linkId, `${A}3`),
    { type: "channel-open", linkId },
    { type: "accepted", linkId },
    { type: "receipt", linkId, match: true },
    joined(linkId, A),
    { type: "remove", linkId },
  );
  assert.ok(effects.length >= 10);
  assert.ok(effects.some((effect) => effect.type === "host"));
  for (const effect of effects) {
    const text = JSON.stringify(effect);
    assert.ok(!text.includes(name), text);
    assert.ok(!text.includes(link.secret), text);
    assert.ok(!text.includes(link.url), text);
    assert.deepEqual(
      Object.keys(effect).sort(),
      {
        refuse: ["attempt", "linkId", "reason", "type"],
        start: ["attempt", "iceServers", "linkId", "type"],
        host: ["type"],
        restart: ["iceServers", "linkId", "type"],
      }[effect.type as string] ?? ["linkId", "type"],
    );
  }
});

test("add with an email starts its mail at sending and keeps both through attempts", () => {
  const link = createLink(ORIGIN);
  const { linkId } = link;
  const email = "anna@example.se";
  const added = run(initialSenderState, { type: "add", link, name: "Anna", email });
  assert.deepEqual(added.effects, []);
  assert.deepEqual(added.state.recipients, [
    { name: "Anna", ...link, status: "waiting", bytesSent: 0, email, mail: "sending" },
  ]);

  const { state, effects } = run(
    added.state,
    { type: "email", linkId, status: "sent" },
    { type: "joined", linkId, attempt: A, iceServers: [], turn: true, allowRelay: true },
    { type: "dropped", linkId },
  );
  assert.ok(effects.every((effect) => !JSON.stringify(effect).includes(email)));
  assert.equal(statusOf(state, linkId), "waiting");
  assert.equal(findRecipient(state, linkId)?.email, email);
  assert.equal(findRecipient(state, linkId)?.mail, "sent");
});

test("email keeps the latest status, except that verified stays and a notice reply never replaces a code", () => {
  const link = createLink(ORIGIN);
  const { linkId } = link;
  const added = run(initialSenderState, {
    type: "add",
    link,
    name: "Anna",
    email: "anna@example.se",
  }).state;
  const mailAfter = (...statuses: EmailStatus[]) =>
    findRecipient(
      run(added, ...statuses.map((status): SenderAction => ({ type: "email", linkId, status })))
        .state,
      linkId,
    )?.mail;

  assert.equal(mailAfter("sent", "verifying", "verified"), "verified");
  assert.equal(mailAfter("limit"), "limit");
  assert.equal(
    mailAfter("sent", "verifying", "verified", "verifying"),
    "verified",
    "another browser asking for a code does not hide that someone verified",
  );
  assert.equal(mailAfter("failed", "verifying"), "verifying", "a timed-out notice arrived");
  assert.equal(mailAfter("failed", "verifying", "verified"), "verified");
  for (const late of ["sent", "failed", "limit"] as const) {
    assert.equal(mailAfter("verifying", late), "verifying", `a late ${late} after a code`);
    assert.equal(mailAfter("verifying", "verified", late), "verified", `a late ${late}`);
  }

  const verified = run(added, { type: "email", linkId, status: "verified" }).state;
  const late = update(verified, { type: "email", linkId, status: "verifying" });
  assert.equal(late.state, verified);
  assert.deepEqual(late.effects, []);
});

test("email is ignored for an unknown link and for a recipient without an address", () => {
  const { state, linkId } = withRecipient();
  const plain = update(state, { type: "email", linkId, status: "sent" });
  assert.equal(plain.state, state);
  assert.deepEqual(plain.effects, []);
  assert.equal(findRecipient(state, linkId)?.mail, undefined);

  const stranger = createLink(ORIGIN).linkId;
  const unknown = update(state, { type: "email", linkId: stranger, status: "verified" });
  assert.equal(unknown.state, state);
  assert.deepEqual(unknown.effects, []);
});

test("a mark makes the recipient's link the one the server emailed; a refusal keeps it plain", () => {
  const mark = "MMMMMMMMMMMMMMMMMMMMMM";
  const after = (...actions: Omit<Extract<SenderAction, { type: "email" }>, "linkId">[]) => {
    const link = createLink(ORIGIN);
    const { linkId } = link;
    const { state } = run(
      initialSenderState,
      { type: "add", link, name: "Anna", email: "anna@example.se" },
      ...actions.map((action): SenderAction => ({ ...action, linkId })),
    );
    return { link, recipient: findRecipient(state, linkId) };
  };

  for (const status of ["sent", "failed"] as const) {
    const { link, recipient } = after(
      { type: "email", status, mark },
      { type: "email", status: "verifying" },
    );
    assert.equal(recipient?.mark, mark);
    assert.equal(recipient?.url, `${ORIGIN}/r/${link.linkId}#e.${mark}.${link.secret}`);
    assert.equal(recipient?.mail, "verifying");
  }
  const { link: early, recipient: late } = after(
    { type: "email", status: "verifying" },
    { type: "email", status: "sent", mark },
  );
  assert.equal(late?.mail, "verifying", "the notice reply came after a code");
  assert.equal(late?.url, `${ORIGIN}/r/${early.linkId}#e.${mark}.${early.secret}`);
  // A refusal without a mark comes after the server got the secret, so the page swaps in a
  // fresh link (see "a link whose email the server refused ..." below).
  for (const status of ["limit", "failed"] as const) {
    const { link, recipient } = after({ type: "email", status });
    assert.equal(recipient?.mark, undefined);
    assert.equal(recipient?.url, link.url, "without a fresh link, the page's own failure");
  }
  const { link, recipient } = after();
  assert.equal(recipient?.url, link.url);
});

test("a link whose email the server refused is not offered for sharing by hand (FID-237)", () => {
  for (const status of ["limit", "failed"] as const) {
    const link = createLink(ORIGIN);
    const fresh = createLink(ORIGIN);
    // By now the send page has sent this link's secret to the server in the `email` message.
    const { state, effects } = run(
      initialSenderState,
      { type: "add", link, name: "Anna", email: "anna@example.se" },
      { type: "email", linkId: link.linkId, status, fresh },
    );
    assert.deepEqual(effects, []);
    for (const recipient of state.recipients) {
      // What RecipientList shows Copy and Share for.
      const shareable =
        recipient.status === "waiting" && !unmarked(recipient) && !recipient.unbound;
      assert.ok(
        !(shareable && recipient.url.includes(link.secret)),
        "the card offers the link whose secret the server received",
      );
    }
    assert.deepEqual(state.recipients, [
      {
        name: "Anna",
        ...fresh,
        status: "waiting",
        bytesSent: 0,
        email: "anna@example.se",
        mail: status,
      },
    ]);
    assert.deepEqual(hostedLinks(state), [fresh.linkId], "the old link ID is no longer hosted");
    const stranger = update(state, joined(link.linkId, A));
    assert.deepEqual(stranger.effects, [
      { type: "refuse", linkId: link.linkId, attempt: A, reason: "unknown" },
    ]);
  }
});

test("a refused email ends a join on the old link and refuses it as unknown", () => {
  const link = createLink(ORIGIN);
  const fresh = createLink(ORIGIN);
  const { state, effects } = run(
    initialSenderState,
    { type: "add", link, name: "Anna", email: "anna@example.se" },
    joined(link.linkId, A),
    { type: "email", linkId: link.linkId, status: "failed", fresh },
  );
  assert.deepEqual(effects.slice(1), [
    { type: "refuse", linkId: link.linkId, attempt: A, reason: "unknown" },
    { type: "close", linkId: link.linkId },
  ]);
  assert.equal(statusOf(state, fresh.linkId), "waiting");
  assert.equal(findRecipient(state, fresh.linkId)?.attempt, undefined);
});

test("the page's own failure keeps its link, and a failure with a mark stays the emailed link", () => {
  const mark = "MMMMMMMMMMMMMMMMMMMMMM";
  const link = createLink(ORIGIN);
  const added = run(initialSenderState, {
    type: "add",
    link,
    name: "Anna",
    email: "anna@example.se",
  }).state;
  // The socket was closed, so no `email` message left the page: no fresh link.
  const own = update(added, { type: "email", linkId: link.linkId, status: "failed" }).state;
  assert.deepEqual(hostedLinks(own), [link.linkId]);
  assert.equal(findRecipient(own, link.linkId)?.url, link.url);
  assert.equal(findRecipient(own, link.linkId)?.mail, "failed");

  // The server took the link and its notice failed: the marked link is still the emailed one.
  const fresh = createLink(ORIGIN);
  const marked = update(added, {
    type: "email",
    linkId: link.linkId,
    status: "failed",
    mark,
    fresh,
  }).state;
  assert.deepEqual(hostedLinks(marked), [link.linkId]);
  assert.equal(findRecipient(marked, link.linkId)?.mark, mark);
  assert.equal(findRecipient(marked, fresh.linkId), undefined);
  // And a refusal after a mark changes nothing about the link.
  const late = update(marked, { type: "email", linkId: link.linkId, status: "limit", fresh });
  assert.deepEqual(hostedLinks(late.state), [link.linkId]);
});

test("a verifying or verified reply before the notice reply still counts as bound on server-lost", () => {
  for (const status of ["verifying", "verified"] as const) {
    const link = createLink(ORIGIN);
    const { state } = run(
      initialSenderState,
      { type: "add", link, name: "Anna", email: "anna@example.se" },
      { type: "email", linkId: link.linkId, status },
    );
    const recipient = findRecipient(state, link.linkId);
    assert.equal(recipient?.mark, undefined);
    assert.ok(emailBound(recipient as Recipient));
    assert.ok(unmarked(recipient as Recipient));
    const lost = update(state, { type: "server-lost" }).state;
    assert.deepEqual(hostedLinks(lost), []);
  }
});

test("a failed reply without a mark leaves a plain link hosted: the fresh one from the server's, the same one from the page's own", () => {
  const link = createLink(ORIGIN);
  const fresh = createLink(ORIGIN);
  const added = run(initialSenderState, {
    type: "add",
    link,
    name: "Anna",
    email: "anna@example.se",
  }).state;
  const cases = [
    [update(added, { type: "email", linkId: link.linkId, status: "failed", fresh }).state, fresh],
    [update(added, { type: "email", linkId: link.linkId, status: "failed" }).state, link],
  ] as const;
  for (const [state, hosted] of cases) {
    assert.ok(!emailBound(findRecipient(state, hosted.linkId) as Recipient));
    assert.deepEqual(hostedLinks(update(state, { type: "server-lost" }).state), [hosted.linkId]);
  }
});

test("server-lost drops noConnect and noRelay from a recipient it unbinds", () => {
  for (const turn of [true, false]) {
    const link = createLink(ORIGIN);
    const { state } = run(
      initialSenderState,
      { type: "add", link, name: "Anna", email: "anna@example.se" },
      joined(link.linkId, A, turn),
      { type: "stalled", linkId: link.linkId },
      { type: "dropped", linkId: link.linkId },
    );
    const before = findRecipient(state, link.linkId);
    assert.ok(before && (turn ? "noConnect" : "noRelay") in before);
    const after = findRecipient(update(state, { type: "server-lost" }).state, link.linkId);
    assert.equal(after?.unbound, true);
    assert.equal(after && "noConnect" in after, false);
    assert.equal(after && "noRelay" in after, false);
  }
});

test("server-lost unbinds every link the server emailed or may have emailed, and stops hosting it", () => {
  const mark = "MMMMMMMMMMMMMMMMMMMMMM";
  const [plain, sending, sent, limited, receiving] = Array.from({ length: 5 }, () =>
    createLink(ORIGIN),
  ) as [Link, Link, Link, Link, Link];
  const email = "anna@example.se";
  const { state } = run(
    initialSenderState,
    { type: "add", link: plain, name: "Plain" },
    { type: "add", link: sending, name: "Sending", email },
    { type: "add", link: sent, name: "Sent", email },
    { type: "add", link: limited, name: "Limited", email },
    { type: "add", link: receiving, name: "Receiving", email },
    { type: "email", linkId: sent.linkId, status: "sent", mark },
    { type: "email", linkId: limited.linkId, status: "limit" },
    { type: "email", linkId: receiving.linkId, status: "sent", mark },
    joined(receiving.linkId, A),
    { type: "channel-open", linkId: receiving.linkId },
    { type: "accepted", linkId: receiving.linkId },
  );
  const lost = update(state, { type: "server-lost" });
  assert.deepEqual(lost.effects, []);
  const unbound = lost.state.recipients.filter((r) => r.unbound).map((r) => r.linkId);
  assert.deepEqual(unbound, [sending.linkId, sent.linkId, receiving.linkId]);
  assert.deepEqual(hostedLinks(lost.state), [plain.linkId, limited.linkId]);
  assert.equal(statusOf(lost.state, receiving.linkId), "receiving");
  assert.equal(update(lost.state, { type: "server-lost" }).state, lost.state);

  const late = update(lost.state, { type: "email", linkId: sending.linkId, status: "sent", mark });
  assert.equal(late.state, lost.state);
  const removed = run(lost.state, { type: "remove", linkId: sent.linkId }).state;
  assert.deepEqual(hostedLinks(removed), [plain.linkId, limited.linkId]);
});

/** A recipient whose attempt A stalled with a relay up, so the sender is asked. */
function withAsk(name = "Anna") {
  const { state: s0, linkId, link } = withRecipient(name);
  const { state } = run(
    s0,
    joined(linkId, A, false),
    { type: "turn-up", linkId, attempt: A },
    { type: "stalled", linkId },
  );
  return { state, s0, linkId, link };
}

test("a stall with noAsk and the relay refused only notes it, and the timeout sets noRelay", () => {
  const { state: s0, linkId } = withRecipient();
  const up = run(s0, joined(linkId, A, false), { type: "turn-up", linkId, attempt: A }).state;
  const stalled = update(up, { type: "stalled", linkId, noAsk: true });
  assert.deepEqual(stalled.effects, []);
  const recipient = findRecipient(stalled.state, linkId);
  assert.equal(recipient?.status, "connecting");
  assert.equal(recipient?.stalled, true);
  assert.equal(recipient?.ask, undefined);

  const ended = update(stalled.state, { type: "timeout", linkId });
  assert.equal(findRecipient(ended.state, linkId)?.noRelay, true);
  assert.deepEqual(ended.effects, [
    { type: "refuse", linkId, attempt: A, reason: "drop" },
    { type: "close", linkId },
  ]);

  // With the relay allowed, noAsk changes nothing: the grant goes out at once.
  const allowed = update(up, { type: "stalled", linkId, noAsk: true, allowRelay: true });
  assert.deepEqual(
    allowed.effects.map((e) => e.type),
    ["close", "host", "refuse"],
  );
});

test("turn-up is kept only for the current attempt while it is connecting", () => {
  const { state: s0, linkId } = withRecipient();
  const up: SenderAction = { type: "turn-up", linkId, attempt: A };
  assert.equal(update(s0, up).state, s0, "waiting");

  const connecting = run(s0, joined(linkId, A, false)).state;
  const result = update(connecting, up);
  assert.equal(findRecipient(result.state, linkId)?.turnUp, true);
  assert.deepEqual(result.effects, []);
  assert.equal(update(connecting, { ...up, attempt: B }).state, connecting, "another attempt");

  const open = run(connecting, { type: "channel-open", linkId }).state;
  assert.equal(update(open, up).state, open, "offered");

  // The next attempt starts without it.
  const next = run(result.state, { type: "dropped", linkId }, joined(linkId, B, false)).state;
  assert.equal(Object.hasOwn(findRecipient(next, linkId) ?? {}, "turnUp"), false);
});

test("a stall with no relay up only notes it, and the attempt runs on to its timeout", () => {
  const { state: s0, linkId } = withRecipient();
  const connecting = run(s0, joined(linkId, A, false)).state;
  const stalled = update(connecting, { type: "stalled", linkId });
  assert.deepEqual(findRecipient(stalled.state, linkId), {
    ...findRecipient(connecting, linkId),
    stalled: true,
  });
  assert.deepEqual(stalled.effects, []);

  const ended = update(stalled.state, { type: "timeout", linkId });
  assert.deepEqual(findRecipient(ended.state, linkId), {
    ...findRecipient(s0, linkId),
    ended: A,
    noRelay: true,
  });
});

test("a stall is ignored under an allowed relay and outside connecting", () => {
  const { state: s0, linkId } = withRecipient();
  assert.equal(update(s0, { type: "stalled", linkId }).state, s0, "waiting");
  const up: SenderAction = { type: "turn-up", linkId, attempt: A };
  const allowed = run(s0, joined(linkId, A, true), up).state;
  assert.equal(update(allowed, { type: "stalled", linkId }).state, allowed, "relay allowed");
  const open = run(s0, joined(linkId, A, false), up, { type: "channel-open", linkId }).state;
  assert.equal(update(open, { type: "stalled", linkId }).state, open, "offered");
});

test("a stall with a relay up ends the attempt and asks, without refusing the recipient", () => {
  const { state: s0, linkId } = withRecipient();
  const connecting = run(s0, joined(linkId, A, false), {
    type: "turn-up",
    linkId,
    attempt: A,
  }).state;
  const result = update(connecting, { type: "stalled", linkId });
  assert.deepEqual(findRecipient(result.state, linkId), {
    ...findRecipient(s0, linkId),
    ended: A,
    ask: A,
  });
  assert.deepEqual(result.effects, [{ type: "close", linkId }]);
  assert.deepEqual(turnLinks(result.state), []);

  // The page's own timer and the closed peer change nothing while the ask is open.
  for (const late of ["timeout", "dropped", "stalled"] as const) {
    assert.equal(update(result.state, { type: late, linkId }).state, result.state, late);
  }
});

test("a stall with a relay up and the box ticked since the join is answered at once, with no ask", () => {
  const { state: s0, linkId } = withRecipient();
  const connecting = run(s0, joined(linkId, A, false), {
    type: "turn-up",
    linkId,
    attempt: A,
  }).state;
  const result = update(connecting, { type: "stalled", linkId, allowRelay: true });
  // The same as the ask followed by its button.
  const answered = run(connecting, { type: "stalled", linkId }, { type: "allow", linkId }).state;
  assert.deepEqual(result.state, answered);
  assert.deepEqual(findRecipient(result.state, linkId), {
    ...findRecipient(s0, linkId),
    ended: A,
    relay: true,
  });
  assert.deepEqual(result.effects, [
    { type: "close", linkId },
    { type: "host" },
    { type: "refuse", linkId, attempt: A, reason: "turn" },
  ]);
  assert.deepEqual(turnLinks(result.state), [linkId]);

  // Without a relay up the ticked box changes nothing: the attempt only notes the stall.
  const quiet = run(s0, joined(linkId, A, false)).state;
  assert.deepEqual(
    update(quiet, { type: "stalled", linkId, allowRelay: true }),
    update(quiet, { type: "stalled", linkId }),
  );
});

test("a stall that locks the link with the box ticked locks it with no ask and no new grant", () => {
  const { state: s0, linkId } = withChecked();
  let state = s0;
  for (let i = 1; i <= CHECK_ATTEMPTS; i++) {
    const attempt = `${A}${i}`;
    const result = update(
      run(state, joined(linkId, attempt, false), { type: "turn-up", linkId, attempt }).state,
      { type: "stalled", linkId, allowRelay: true },
    );
    state = result.state;
    if (i < CHECK_ATTEMPTS) {
      assert.equal(findRecipient(state, linkId)?.relay, true);
      // A server that heeds the grant would give the next join our relay; this one ignores it
      // and says no relay was allowed, so each attempt still stalls under `turn` false.
      continue;
    }
    const locked = findRecipient(state, linkId);
    assert.equal(locked?.locked, true);
    assert.equal(locked && "ask" in locked, false);
    assert.equal(
      result.effects.some((e) => e.type === "host"),
      false,
    );
  }
});

test("allow sets the grant, hosts again and only then refuses the waiting attempt with turn", () => {
  const { state: asking, s0, linkId } = withAsk();
  const result = update(asking, { type: "allow", linkId });
  assert.deepEqual(findRecipient(result.state, linkId), {
    ...findRecipient(s0, linkId),
    ended: A,
    relay: true,
  });
  assert.deepEqual(result.effects, [
    { type: "host" },
    { type: "refuse", linkId, attempt: A, reason: "turn" },
  ]);
  assert.deepEqual(turnLinks(result.state), [linkId]);

  // Nothing to allow without an ask, also once it is answered.
  assert.deepEqual(update(s0, { type: "allow", linkId }), { state: s0, effects: [] });
  assert.deepEqual(update(result.state, { type: "allow", linkId }), {
    state: result.state,
    effects: [],
  });
});

test("the grant allows the relay for later joins with the checkbox unticked, but not against the server", () => {
  const { state: asking, linkId } = withAsk();
  const granted = update(asking, { type: "allow", linkId }).state;
  const join = (state: SenderState, turn: boolean) =>
    update(state, {
      type: "joined",
      linkId,
      attempt: B,
      iceServers: TURN,
      turn,
      allowRelay: false,
    });

  const allowed = join(granted, true);
  assert.equal(findRecipient(allowed.state, linkId)?.turn, true);
  assert.deepEqual(allowed.effects, [{ type: "start", linkId, attempt: B, iceServers: TURN }]);
  assert.deepEqual(join(granted, false).effects, [
    { type: "start", linkId, attempt: B, iceServers: [] },
  ]);
  assert.equal(findRecipient(join(asking, true).state, linkId)?.turn, false, "no grant");

  // It survives a failed attempt, and ends with the delivery.
  const dropped = run(allowed.state, { type: "dropped", linkId }).state;
  assert.equal(findRecipient(dropped, linkId)?.relay, true);
  assert.deepEqual(turnLinks(dropped), [linkId]);
  const delivered = run(
    allowed.state,
    { type: "channel-open", linkId },
    { type: "accepted", linkId },
    { type: "receipt", linkId, match: true },
  ).state;
  assert.deepEqual(turnLinks(delivered), []);
  assert.deepEqual(turnLinks(run(dropped, { type: "remove", linkId }).state), []);
});

test("grants-refused drops every grant and keeps the links hosted", () => {
  const { state: asking, s0, linkId } = withAsk();
  const granted = update(asking, { type: "allow", linkId }).state;
  const other = update(granted, { type: "add", link: createLink(ORIGIN), name: "Erik" }).state;
  const result = update(other, { type: "grants-refused" });
  assert.deepEqual(result.effects, []);
  assert.deepEqual(findRecipient(result.state, linkId), { ...findRecipient(s0, linkId), ended: A });
  assert.deepEqual(turnLinks(result.state), []);
  assert.deepEqual(hostedLinks(result.state), hostedLinks(other));
  // The untouched recipient keeps its object.
  assert.equal(result.state.recipients[1], other.recipients[1]);

  // Without a grant there is nothing to drop.
  assert.deepEqual(update(s0, { type: "grants-refused" }), { state: s0, effects: [] });
});

test("allow without a link allows every asking link, with one host before the refusals", () => {
  const a = withAsk("Anna");
  const b = withAsk("Erik");
  const c = withRecipient("Mia");
  const state: SenderState = {
    recipients: [...a.state.recipients, ...b.state.recipients, ...c.state.recipients],
  };
  const result = update(state, { type: "allow" });
  assert.deepEqual(result.effects, [
    { type: "host" },
    { type: "refuse", linkId: a.linkId, attempt: A, reason: "turn" },
    { type: "refuse", linkId: b.linkId, attempt: A, reason: "turn" },
  ]);
  assert.deepEqual(turnLinks(result.state), [a.linkId, b.linkId]);
  assert.equal(
    result.state.recipients.some((r) => "ask" in r),
    false,
  );
  assert.equal(findRecipient(result.state, c.linkId), findRecipient(state, c.linkId));
  assert.deepEqual(update(c.state, { type: "allow" }), { state: c.state, effects: [] });
});

test("the recipient leaving, our server dropping or a new join takes the ask away with no grant", () => {
  const { state: asking, s0, linkId } = withAsk();
  const ends: SenderAction[] = [{ type: "left", linkId }, { type: "server-lost" }];
  for (const end of ends) {
    const result = update(asking, end);
    assert.deepEqual(
      findRecipient(result.state, linkId),
      { ...findRecipient(s0, linkId), ended: A },
      end.type,
    );
    assert.deepEqual(result.effects, [], end.type);
    assert.deepEqual(update(result.state, { type: "allow", linkId }).effects, [], end.type);
  }
  const rejoined = findRecipient(update(asking, joined(linkId, B, false)).state, linkId);
  assert.equal(rejoined?.status, "connecting");
  assert.equal(rejoined && "ask" in rejoined, false);
});

test("a link that replaces one whose email was refused doesn't inherit the grant", () => {
  const link = createLink(ORIGIN);
  const fresh = createLink(ORIGIN);
  const { linkId } = link;
  const { state } = run(
    initialSenderState,
    { type: "add", link, name: "Anna", email: "anna@example.se" },
    joined(linkId, A, false),
    { type: "turn-up", linkId, attempt: A },
    { type: "stalled", linkId },
    { type: "allow", linkId },
    { type: "email", linkId, status: "limit", fresh },
  );
  const replaced = findRecipient(state, fresh.linkId);
  assert.ok(replaced);
  assert.equal("relay" in replaced, false);
  assert.deepEqual(turnLinks(state), []);
});

function withChecked(name = "Anna") {
  const link = createLink(ORIGIN);
  const { state } = run(initialSenderState, { type: "add", link, name, check: true });
  return { state, linkId: link.linkId, link };
}

test("an added recipient keeps its check choice", () => {
  const checked = withChecked();
  assert.equal(findRecipient(checked.state, checked.linkId)?.check, true);
  const plain = withRecipient();
  assert.equal(Object.hasOwn(findRecipient(plain.state, plain.linkId) ?? {}, "check"), false);
  const off = run(initialSenderState, {
    type: "add",
    link: createLink(ORIGIN),
    name: "A",
    check: false,
  });
  assert.equal(Object.hasOwn(off.state.recipients[0] ?? {}, "check"), false);
});

test("an added request recipient keeps the job's key through its attempts", () => {
  const link = createLink(ORIGIN);
  const { state } = run(
    initialSenderState,
    { type: "add", link, name: "", jobKey: "key" },
    joinedNoRestart(link.linkId, A),
    { type: "dropped", linkId: link.linkId },
  );
  assert.equal(findRecipient(state, link.linkId)?.jobKey, "key");
  assert.equal(Object.hasOwn(withRecipient().state.recipients[0] ?? {}, "jobKey"), false);
});

test("a checked recipient waits in checking until both confirmed", () => {
  const { state: s0, linkId } = withChecked();
  const open = run(s0, joined(linkId, A), { type: "channel-open", linkId });
  assert.equal(statusOf(open.state, linkId), "checking");
  assert.equal(update(open.state, joined(linkId, B)).effects[0]?.type, "refuse");
  const checked = update(open.state, { type: "checked", linkId });
  assert.equal(statusOf(checked.state, linkId), "offered");
  assert.deepEqual(checked.effects, []);

  const plain = withRecipient();
  const plainOpen = run(plain.state, joined(plain.linkId, A), {
    type: "channel-open",
    linkId: plain.linkId,
  });
  assert.equal(statusOf(plainOpen.state, plain.linkId), "offered");
  assert.equal(
    statusOf(
      update(plainOpen.state, { type: "checked", linkId: plain.linkId }).state,
      plain.linkId,
    ),
    "offered",
  );
});

test("it differs: back to waiting with the reason, the attempt refused and closed", () => {
  const { state: s0, linkId } = withChecked();
  const { state } = run(s0, joined(linkId, A), { type: "channel-open", linkId });
  const result = update(state, { type: "check-differs", linkId });
  const recipient = findRecipient(result.state, linkId);
  assert.equal(recipient?.status, "waiting");
  assert.equal(recipient?.error, CHECK_DIFFERS);
  assert.equal(recipient?.checkFailures, 1);
  assert.deepEqual(result.effects, [
    { type: "refuse", linkId, attempt: A, reason: "drop" },
    { type: "close", linkId },
  ]);
  const retry = update(result.state, joined(linkId, B));
  assert.equal(statusOf(retry.state, linkId), "connecting");
  assert.equal(findRecipient(retry.state, linkId)?.error, undefined);
  assert.equal(findRecipient(retry.state, linkId)?.checkFailures, 1);
});

const open = (linkId: string): SenderAction => ({ type: "channel-open", linkId });
const differs = (linkId: string): SenderAction => ({ type: "check-differs", linkId });

// What the other side, our server or time can do once a number differed.
const afterDiffers: [what: string, actions: (linkId: string) => SenderAction[]][] = [
  ["nothing more happens", () => []],
  ["someone joins", (id) => [joined(id, B)]],
  ["a new number waits", (id) => [joined(id, B), open(id)]],
  ["a join can't connect", (id) => [joined(id, B), { type: "timeout", linkId: id }]],
  ["a joiner leaves", (id) => [joined(id, B), { type: "left", linkId: id }]],
  ["a new check is dropped", (id) => [joined(id, B), open(id), { type: "dropped", linkId: id }]],
  ["a new check expires", (id) => [joined(id, B), open(id), { type: "timeout", linkId: id }]],
  ["the server is lost", (id) => [joined(id, B), { type: "server-lost" }]],
  [
    "another version joins",
    (id) => [joined(id, B), { type: "outdated", linkId: id, older: "sender" }],
  ],
  [
    "a stall asks for our relay",
    (id) => [
      joined(id, B, false),
      { type: "turn-up", linkId: id, attempt: B },
      { type: "stalled", linkId: id },
    ],
  ],
  ["a file is lost", () => [{ type: "file-lost" }]],
  [
    "all five attempts are used up",
    (id) =>
      [B, C, "D", "E"].flatMap((attempt) => [
        joined(id, attempt),
        { type: "left", linkId: id } as const,
      ]),
  ],
];
for (const [what, actions] of afterDiffers) {
  test(`a number that differed stays noted when ${what}`, () => {
    const { state: s0, linkId } = withChecked();
    const { state } = run(s0, joined(linkId, A), open(linkId), differs(linkId), ...actions(linkId));
    assert.equal(checkNote(findRecipient(state, linkId) as Recipient), "differed");
  });
}

test("the fifth attempt that differs notes it and locks the link", () => {
  const { state: s0, linkId } = withChecked();
  const { state } = run(
    s0,
    ...[A, B, C, "D"].flatMap((a) => [joined(linkId, a), { type: "left", linkId } as const]),
    joined(linkId, "E"),
    open(linkId),
    differs(linkId),
  );
  assert.equal(findRecipient(state, linkId)?.error, CHECK_LIMIT);
  assert.equal(findRecipient(state, linkId)?.lastCheck, "differed");
});

test("a number that differed stays noted on the link that replaces one whose email was refused", () => {
  const link = createLink(ORIGIN);
  const fresh = createLink(ORIGIN);
  const { linkId } = link;
  const { state } = run(
    initialSenderState,
    { type: "add", link, name: "Anna", email: "anna@example.se", check: true },
    joined(linkId, A),
    open(linkId),
    differs(linkId),
    { type: "email", linkId, status: "failed", fresh },
  );
  assert.equal(findRecipient(state, fresh.linkId)?.lastCheck, "differed");
});

test("the sender's own differs is noted at once, whatever then ends the attempt", () => {
  for (const type of ["dropped", "timeout"] as const) {
    const { state: s0, linkId } = withChecked();
    const { state } = run(s0, joined(linkId, A), open(linkId), { type: "mismatch", linkId });
    assert.equal(statusOf(state, linkId), "checking");
    assert.equal(findRecipient(state, linkId)?.lastCheck, "differed");
    const ended = run(state, { type, linkId }, joined(linkId, B)).state;
    assert.equal(findRecipient(ended, linkId)?.lastCheck, "differed", type);
  }
});

// Every way a check can end before both confirmed the number.
const cutOff: [how: string, end: (linkId: string) => SenderAction[]][] = [
  ["the connection drops", (id) => [{ type: "dropped", linkId: id }]],
  [
    "the recipient leaves",
    (id) => [
      { type: "left", linkId: id },
      { type: "dropped", linkId: id },
    ],
  ],
  ["the time runs out", (id) => [{ type: "timeout", linkId: id }]],
  [
    "the server is lost, and then the connection",
    (id) => [{ type: "server-lost" }, { type: "dropped", linkId: id }],
  ],
  ["it joins again on a sender without ICE restarts", (id) => [joinedNoRestart(id, A)]],
];
for (const [how, end] of cutOff) {
  test(`a check that ends because ${how} stays noted until a number is confirmed`, () => {
    const { state: s0, linkId } = withChecked();
    const { state } = run(s0, joined(linkId, A), open(linkId), ...end(linkId));
    assert.equal(findRecipient(state, linkId)?.status, "waiting");
    assert.equal(findRecipient(state, linkId)?.lastCheck, "cut");
    const later = run(state, joined(linkId, B), { type: "left", linkId }, joined(linkId, C)).state;
    assert.equal(checkNote(findRecipient(later, linkId) as Recipient), "cut");
    const matched = run(later, open(linkId), { type: "checked", linkId }).state;
    assert.equal("lastCheck" in (findRecipient(matched, linkId) ?? {}), false);
  });
}

test("once everything went out without a receipt, that stays noted until one comes, in place of a check cut off", () => {
  const { state: s0, linkId } = withChecked();
  const confirmed: SenderAction[] = [open(linkId), { type: "checked", linkId }];
  const sent: SenderAction[] = [
    ...confirmed,
    { type: "accepted", linkId },
    { type: "end-sent", linkId },
  ];
  const lost: SenderAction = { type: "dropped", linkId };
  const after = (...actions: SenderAction[]) =>
    findRecipient(run(s0, joined(linkId, A), ...actions).state, linkId) as Recipient;
  const notes = (r: Recipient) => [arrivalNote(r), checkNote(r)];

  assert.deepEqual(notes(after(...sent)), [undefined, undefined], "the receipt may still come");
  assert.deepEqual(notes(after(...sent, lost)), ["now", undefined]);
  const again = [...sent, lost, joined(linkId, B)];
  assert.deepEqual(notes(after(...again)), ["earlier", undefined]);
  assert.deepEqual(notes(after(...again, { type: "left", linkId })), ["earlier", undefined]);
  const cut = after(...again, open(linkId), lost);
  assert.equal(cut.lastCheck, "cut");
  assert.deepEqual(notes(cut), ["earlier", undefined], "one plain line at most");
  assert.deepEqual(notes(after(...again, open(linkId), differs(linkId))), ["earlier", "differed"]);
  const receipt: SenderAction = { type: "receipt", linkId, match: true };
  assert.deepEqual(notes(after(...again, ...sent, receipt)), [undefined, undefined]);
});

test("losing the server during a check ends nothing and notes nothing", () => {
  const { state: s0, linkId } = withChecked();
  const { state } = run(s0, joined(linkId, A), open(linkId), { type: "server-lost" });
  assert.equal(statusOf(state, linkId), "checking");
  assert.equal(findRecipient(state, linkId)?.lastCheck, undefined);
});

test("an attempt that ends before its channel opened, or without a check, notes nothing", () => {
  const checked = withChecked();
  const early = run(checked.state, joined(checked.linkId, A), {
    type: "left",
    linkId: checked.linkId,
  }).state;
  assert.equal(findRecipient(early, checked.linkId)?.lastCheck, undefined);
  const plain = withRecipient();
  const { state } = run(plain.state, joined(plain.linkId, A), open(plain.linkId), {
    type: "dropped",
    linkId: plain.linkId,
  });
  assert.equal(findRecipient(state, plain.linkId)?.lastCheck, undefined);
});

test("a number that differed wins over a check that was cut off, in either order", () => {
  const { state: s0, linkId } = withChecked();
  const cut: SenderAction[] = [open(linkId), { type: "dropped", linkId }];
  const said: SenderAction[] = [open(linkId), differs(linkId)];
  for (const [first, second] of [
    [cut, said],
    [said, cut],
  ] as const) {
    const { state } = run(s0, joined(linkId, A), ...first, joined(linkId, B), ...second);
    assert.equal(checkNote(findRecipient(state, linkId) as Recipient), "differed");
  }
});

test("a check that was cut off is left to the status while that says it: the time ran out or five attempts", () => {
  const { state: s0, linkId } = withChecked();
  const expired = run(s0, joined(linkId, A), open(linkId), { type: "timeout", linkId }).state;
  assert.equal(checkNote(findRecipient(expired, linkId) as Recipient), undefined);
  const { state } = run(
    s0,
    ...[A, B, C, "D", "E"].flatMap((attempt) => [
      joined(linkId, attempt),
      open(linkId),
      { type: "dropped", linkId } as const,
    ]),
  );
  const locked = findRecipient(state, linkId) as Recipient;
  assert.equal(locked.error, CHECK_LIMIT);
  assert.equal(locked.lastCheck, "cut");
  assert.equal(checkNote(locked), undefined);
});

test("only a match, or removing the link, takes back that a number differed", () => {
  const { state: s0, linkId, link } = withChecked();
  const { state } = run(
    s0,
    joined(linkId, A),
    open(linkId),
    differs(linkId),
    joined(linkId, B),
    open(linkId),
  );
  const matched = run(state, { type: "checked", linkId }).state;
  assert.equal("lastCheck" in (findRecipient(matched, linkId) ?? {}), false);
  const removed = run(
    state,
    { type: "remove", linkId },
    { type: "add", link, name: "Anna", check: true },
  ).state;
  assert.equal("lastCheck" in (findRecipient(removed, linkId) ?? {}), false);
});

test("failed checked attempts count, and the fifth locks the link", () => {
  const { state: s0, linkId } = withChecked();
  const open: SenderAction = { type: "channel-open", linkId };
  let state = run(
    s0,
    joined(linkId, `${A}1`),
    { type: "dropped", linkId },
    joined(linkId, `${A}2`),
    { type: "left", linkId },
    joined(linkId, `${A}3`),
    { type: "timeout", linkId },
    joined(linkId, `${A}4`),
    open,
    { type: "check-differs", linkId },
  ).state;
  assert.equal(statusOf(state, linkId), "waiting");
  assert.equal(findRecipient(state, linkId)?.checkFailures, 4);
  assert.deepEqual(hostedLinks(state), [linkId]);
  assert.equal(CHECK_ATTEMPTS, 5);

  state = run(state, joined(linkId, B), open).state;
  const fifth = update(state, { type: "check-differs", linkId });
  const locked = findRecipient(fifth.state, linkId);
  assert.equal(locked?.status, "failed");
  assert.equal(locked?.locked, true);
  assert.equal(locked?.error, CHECK_LIMIT);
  assert.equal(locked?.checkFailures, 5);
  assert.deepEqual(fifth.effects, [
    { type: "refuse", linkId, attempt: B, reason: "drop" },
    { type: "close", linkId },
  ]);
  assert.deepEqual(hostedLinks(fifth.state), []);

  const sixth = update(fifth.state, joined(linkId, A));
  assert.deepEqual(sixth.effects, [{ type: "refuse", linkId, attempt: A, reason: "used" }]);
  assert.equal(sixth.state, fifth.state);
});

test("every way a checked attempt ends unconfirmed counts", () => {
  const ends: Array<[string, (linkId: string) => SenderAction[]]> = [
    [
      "dropped while checking",
      (linkId) => [
        { type: "channel-open", linkId },
        { type: "dropped", linkId },
      ],
    ],
    ["a refused relay", (linkId) => [{ type: "path", linkId, attempt: A, path: "relay" }]],
    ["server-lost", () => [{ type: "server-lost" }]],
  ];
  for (const [label, actions] of ends) {
    const { state: s0, linkId } = withChecked();
    const { state } = run(s0, joined(linkId, A, false), ...actions(linkId));
    assert.equal(findRecipient(state, linkId)?.checkFailures, 1, label);
  }
});

test("a stalled, asked attempt counts as a failed check, and the fifth locks the link with no ask", () => {
  const { state: s0, linkId } = withChecked();
  const stall = (state: SenderState, attempt: string) =>
    run(
      state,
      joined(linkId, attempt, false),
      { type: "turn-up", linkId, attempt },
      { type: "stalled", linkId },
    );
  let state = s0;
  for (let i = 1; i < CHECK_ATTEMPTS; i++) {
    // Each restart is a new attempt: the sender refuses one that just ended.
    const asked = stall(state, `${A}${i}`);
    assert.equal(findRecipient(asked.state, linkId)?.checkFailures, i);
    assert.equal(findRecipient(asked.state, linkId)?.ask, `${A}${i}`);
    // The grant and the restart it causes lower nothing.
    state = run(asked.state, { type: "allow", linkId }).state;
    assert.equal(findRecipient(state, linkId)?.checkFailures, i);
  }
  // Without the grant's credentials (the server says no relay), the fifth stall locks.
  const fifth = stall(state, B);
  const locked = findRecipient(fifth.state, linkId);
  assert.equal(locked?.status, "failed");
  assert.equal(locked?.locked, true);
  assert.equal(locked?.error, CHECK_LIMIT);
  assert.equal(locked?.checkFailures, CHECK_ATTEMPTS);
  assert.equal(locked && "ask" in locked, false);
  assert.deepEqual(fifth.effects.slice(-2), [
    { type: "refuse", linkId, attempt: B, reason: "drop" },
    { type: "close", linkId },
  ]);
  assert.deepEqual(hostedLinks(fifth.state), []);
  assert.deepEqual(turnLinks(fifth.state), [], "a locked link is not hosted, so not granted");
  assert.deepEqual(update(fifth.state, { type: "allow", linkId }).effects, []);
  assert.deepEqual(update(fifth.state, joined(linkId, A)).effects, [
    { type: "refuse", linkId, attempt: A, reason: "used" },
  ]);
});

test("a left, timeout or drop that locks the link refuses and closes it", () => {
  const { state: s0, linkId } = withChecked();
  let state = s0;
  for (let i = 0; i < CHECK_ATTEMPTS - 1; i++) {
    state = run(state, joined(linkId, `${A}${i}`), { type: "left", linkId }).state;
  }
  const result = update(run(state, joined(linkId, B)).state, { type: "left", linkId });
  assert.equal(findRecipient(result.state, linkId)?.locked, true);
  assert.deepEqual(result.effects, [
    { type: "refuse", linkId, attempt: B, reason: "drop" },
    { type: "close", linkId },
  ]);
});

test("a check recipient refused as too small after both confirmed doesn't count", () => {
  const { state: s0, linkId } = withChecked();
  const checked = run(
    s0,
    joined(linkId, A),
    { type: "channel-open", linkId },
    { type: "checked", linkId },
  ).state;
  const failed = update(checked, { type: "unsendable", linkId });
  const recipient = findRecipient(failed.state, linkId);
  assert.equal(recipient?.status, "failed");
  assert.equal(recipient?.error, TOO_SMALL_FOR_TEXT);
  assert.equal(recipient?.checkFailures, undefined);
  assert.deepEqual(failed.effects, [
    { type: "refuse", linkId, attempt: A, reason: "drop" },
    { type: "close", linkId },
  ]);
  assert.deepEqual(hostedLinks(failed.state), [linkId]);

  const retry = update(failed.state, joined(linkId, B));
  assert.equal(statusOf(retry.state, linkId), "connecting");
  assert.equal(findRecipient(retry.state, linkId)?.error, undefined);
  assert.deepEqual(retry.effects, [{ type: "start", linkId, attempt: B, iceServers: [] }]);
});

test("a check recipient is never refused as too small before both confirmed", () => {
  const { state: s0, linkId } = withChecked();
  const connecting = run(s0, joined(linkId, A)).state;
  const checking = update(connecting, { type: "channel-open", linkId }).state;
  for (const [label, state] of [
    ["connecting", connecting],
    ["checking", checking],
  ] as const) {
    const result = update(state, { type: "unsendable", linkId });
    assert.equal(result.state, state, label);
    assert.deepEqual(result.effects, [], label);
  }
});

test("a passed check does not count", () => {
  const { state: s0, linkId } = withChecked();
  const { state } = run(
    s0,
    joined(linkId, A),
    { type: "channel-open", linkId },
    { type: "checked", linkId },
    { type: "dropped", linkId },
  );
  assert.equal(statusOf(state, linkId), "waiting");
  assert.equal(findRecipient(state, linkId)?.checkFailures, undefined);
});

test("attempts without the check never count", () => {
  const { state: s0, linkId } = withRecipient();
  let state = s0;
  for (let i = 0; i < CHECK_ATTEMPTS + 1; i++) {
    state = run(state, joined(linkId, `${A}${i}`), { type: "dropped", linkId }).state;
  }
  assert.equal(statusOf(state, linkId), "waiting");
  assert.equal(findRecipient(state, linkId)?.checkFailures, undefined);
  assert.equal(update(state, { type: "check-differs", linkId }).state, state);
});

test("a check that takes too long ends the attempt and counts", () => {
  const { state: s0, linkId } = withChecked();
  const { state } = run(s0, joined(linkId, A), { type: "channel-open", linkId });
  const result = update(state, { type: "timeout", linkId });
  const recipient = findRecipient(result.state, linkId);
  assert.equal(recipient?.status, "waiting");
  assert.equal(recipient?.error, CHECK_EXPIRED);
  assert.equal(recipient?.checkFailures, 1);
  assert.deepEqual(result.effects, [
    { type: "refuse", linkId, attempt: A, reason: "drop" },
    { type: "close", linkId },
  ]);
  const offered = run(state, { type: "checked", linkId }).state;
  assert.equal(update(offered, { type: "timeout", linkId }).state, offered);
  assert.equal(CHECK_TIMEOUT_MS, 5 * 60_000);
});

test("outdated fails a connecting recipient with the page that must reload, closes without a refusal, and the next join retries", () => {
  for (const [older, error] of [
    ["sender", SENDER_OUTDATED],
    ["recipient", RECIPIENT_OUTDATED],
  ] as const) {
    const { state: s0, linkId } = withRecipient();
    const original = findRecipient(s0, linkId);
    const connecting = update(s0, joined(linkId, A, false)).state;
    const failed = update(connecting, { type: "outdated", linkId, older });
    assert.deepEqual(findRecipient(failed.state, linkId), {
      ...original,
      status: "failed",
      bytesSent: 0,
      ended: A,
      error,
    });
    assert.deepEqual(failed.effects, [{ type: "close", linkId }]);

    const offered = update(connecting, { type: "channel-open", linkId }).state;
    const late = update(offered, { type: "outdated", linkId, older });
    assert.equal(late.state, offered);
    assert.deepEqual(late.effects, []);

    const retry = update(failed.state, joined(linkId, B));
    assert.equal(statusOf(retry.state, linkId), "connecting");
    assert.equal(findRecipient(retry.state, linkId)?.error, undefined);
  }
});

test("an attempt that ends on another frame version doesn't count as a failed check", () => {
  const { state: s0, linkId } = withChecked();
  let state = s0;
  for (let i = 0; i < CHECK_ATTEMPTS + 1; i++) {
    state = run(state, joined(linkId, `${A}${i}`), {
      type: "outdated",
      linkId,
      older: "recipient",
    }).state;
  }
  const recipient = findRecipient(state, linkId);
  assert.equal(recipient?.checkFailures, undefined);
  assert.equal(recipient?.locked, undefined);
  assert.deepEqual(hostedLinks(state), [linkId]);
});

test("file-lost fails and locks every unsent link, closing active ones without a refusal", () => {
  const sent = withRecipient("Anna");
  const busy = withRecipient("Erik");
  const idle = withRecipient("Mia");
  const checked = withChecked("Olle");
  const open: SenderAction = { type: "channel-open", linkId: checked.linkId };
  let state = initialSenderState;
  for (const [link, name] of [
    [sent.link, "Anna"],
    [busy.link, "Erik"],
    [idle.link, "Mia"],
  ] as const) {
    state = run(state, { type: "add", link, name }).state;
  }
  state = run(state, { type: "add", link: checked.link, name: "Olle", check: true }).state;
  for (let i = 0; i < CHECK_ATTEMPTS; i++) {
    state = run(state, joined(checked.linkId, `${A}${i}`), open, {
      type: "check-differs",
      linkId: checked.linkId,
    }).state;
  }
  state = run(
    state,
    joined(sent.linkId, A),
    { type: "channel-open", linkId: sent.linkId },
    { type: "accepted", linkId: sent.linkId },
    { type: "receipt", linkId: sent.linkId, match: true },
    joined(busy.linkId, B),
  ).state;
  const before = state;

  const result = update(state, { type: "file-lost" });
  for (const id of [busy.linkId, idle.linkId]) {
    const lost = findRecipient(result.state, id);
    assert.equal(lost?.status, "failed");
    assert.equal(lost?.error, FILE_LOST);
    assert.equal(lost?.locked, true);
    for (const key of ["attempt", "ask", "noRelay", "noConnect"] as const) {
      assert.equal(lost?.[key], undefined);
    }
  }
  assert.equal(findRecipient(result.state, sent.linkId), findRecipient(before, sent.linkId));
  assert.equal(findRecipient(result.state, checked.linkId)?.error, CHECK_LIMIT);
  assert.deepEqual(result.effects, [{ type: "close", linkId: busy.linkId }]);
  assert.deepEqual(hostedLinks(result.state), [sent.linkId]);
  assert.deepEqual(armedLinks(result.state, new Map([[busy.linkId, { attempt: B }]])), []);

  const again = update(result.state, { type: "file-lost" });
  assert.equal(again.state, result.state);
  assert.deepEqual(again.effects, []);

  const late = update(result.state, joined(idle.linkId, A));
  assert.equal(late.state, result.state);
  assert.deepEqual(late.effects, [
    { type: "refuse", linkId: idle.linkId, attempt: A, reason: "used" },
  ]);
});

function withOfferedAndReceiving() {
  const offered = withRecipient("Anna");
  const receiving = withRecipient("Erik");
  let state = initialSenderState;
  for (const [link, name] of [
    [offered.link, "Anna"],
    [receiving.link, "Erik"],
  ] as const) {
    state = run(state, { type: "add", link, name }).state;
  }
  state = run(
    state,
    joined(offered.linkId, A),
    { type: "channel-open", linkId: offered.linkId },
    joined(receiving.linkId, B),
    { type: "channel-open", linkId: receiving.linkId },
    { type: "accepted", linkId: receiving.linkId },
  ).state;
  assert.equal(findRecipient(state, offered.linkId)?.status, "offered");
  assert.equal(findRecipient(state, receiving.linkId)?.status, "receiving");
  return { state, offered, receiving };
}

test("file-lost leaves offered and receiving links alone, and locks one that later ends", () => {
  const { state, offered, receiving } = withOfferedAndReceiving();

  const result = update(state, { type: "file-lost" });
  assert.equal(result.state.fileLost, true);
  assert.deepEqual(result.state.recipients, state.recipients);
  assert.deepEqual(result.effects, []);

  // Another action keeps the flag and locks the one that ends, with no second file-lost.
  const dropped = update(result.state, { type: "dropped", linkId: receiving.linkId });
  const after = findRecipient(dropped.state, receiving.linkId);
  assert.equal(after?.error, FILE_LOST);
  assert.equal(after?.locked, true);
  assert.equal(dropped.state.fileLost, true);
  assert.equal(findRecipient(dropped.state, offered.linkId)?.status, "offered");
  assert.equal(update(dropped.state, { type: "server-lost" }).state.fileLost, true);
  assert.equal(
    update(dropped.state, { type: "remove", linkId: offered.linkId }).state.fileLost,
    true,
  );
  const refused = update(dropped.state, joined(receiving.linkId, A));
  assert.equal(refused.state, dropped.state);
});

test("after file-lost a matching receipt still delivers", () => {
  const { state, receiving } = withOfferedAndReceiving();
  const lost = update(state, { type: "file-lost" }).state;
  const done = update(lost, { type: "receipt", linkId: receiving.linkId, match: true });
  assert.equal(findRecipient(done.state, receiving.linkId)?.status, "delivered");
  assert.equal(findRecipient(done.state, receiving.linkId)?.locked, undefined);
});

test("after file-lost a failed attempt is locked with FILE_LOST, so its card offers no retry", () => {
  const { state, receiving } = withOfferedAndReceiving();
  const lost = update(state, { type: "file-lost" }).state;
  const bad = update(lost, { type: "receipt", linkId: receiving.linkId, match: false });
  const recipient = findRecipient(bad.state, receiving.linkId);
  assert.equal(recipient?.status, "failed");
  assert.equal(recipient?.error, FILE_LOST);
  assert.equal(recipient?.locked, true);
});

test("reset clears the file-lost flag, also with no recipients", () => {
  const { state } = withOfferedAndReceiving();
  const lost = update(state, { type: "file-lost" }).state;
  assert.equal(update(lost, { type: "reset" }).state.fileLost, undefined);
  const empty = update(initialSenderState, { type: "file-lost" }).state;
  assert.equal(empty.fileLost, true);
  assert.equal(update(empty, { type: "reset" }).state.fileLost, undefined);
});

test("add after file-lost adds nobody, until a reset", () => {
  const { state } = withOfferedAndReceiving();
  const lost = update(state, { type: "file-lost" }).state;
  const added = update(lost, { type: "add", link: createLink(ORIGIN), name: "Late" });
  assert.equal(added.state, lost);
  assert.deepEqual(added.effects, []);
  const fresh = update(lost, { type: "reset" }).state;
  const link = createLink(ORIGIN);
  const again = update(fresh, { type: "add", link, name: "New" });
  assert.equal(findRecipient(again.state, link.linkId)?.status, "waiting");
});

/** A request link's recipient after `steps`, each given its link ID. */
function requestRecipient(...steps: ((linkId: string) => SenderAction)[]) {
  const link = createLink(ORIGIN);
  const { linkId } = link;
  const add: SenderAction = { type: "add", link, name: "", jobKey: "key" };
  const { state } = run(initialSenderState, add, ...steps.map((step) => step(linkId)));
  return { state, linkId };
}

const accepted = (linkId: string): SenderAction => ({ type: "accepted", linkId });

test("used-up locks a waiting request recipient as failed with CHECK_LIMIT", () => {
  const { state, linkId } = requestRecipient();
  const result = update(state, { type: "used-up", linkId });
  const recipient = findRecipient(result.state, linkId);
  assert.equal(recipient?.status, "failed");
  assert.equal(recipient?.error, CHECK_LIMIT);
  assert.equal(recipient?.locked, true);
  assert.deepEqual(result.effects, []);
  assert.deepEqual(hostedLinks(result.state), []);
});

test("used-up locks a declined or failed request recipient and keeps its ending", () => {
  const declined = requestRecipient(
    (l) => joined(l, A),
    open,
    (l) => ({ type: "declined", linkId: l }),
  );
  const failed = requestRecipient(
    (l) => joined(l, A),
    open,
    accepted,
    (l) => ({
      type: "receipt",
      linkId: l,
      match: false,
    }),
  );
  for (const [made, status, error] of [
    [declined, "declined", undefined],
    [failed, "failed", CHECKSUM_MISMATCH],
  ] as const) {
    assert.equal(statusOf(made.state, made.linkId), status);
    const result = update(made.state, { type: "used-up", linkId: made.linkId });
    const locked = findRecipient(result.state, made.linkId);
    assert.equal(locked?.status, status);
    assert.equal(locked?.error, error);
    assert.equal(locked?.locked, true);
  }
});

test("used-up leaves an active, locked or delivered recipient, or one with no jobKey, alone", () => {
  const used = requestRecipient();
  const cases = {
    connecting: requestRecipient((l) => joined(l, A)),
    offered: requestRecipient((l) => joined(l, A), open),
    delivered: requestRecipient(
      (l) => joined(l, A),
      open,
      accepted,
      (l) => ({
        type: "receipt",
        linkId: l,
        match: true,
      }),
    ),
    locked: {
      linkId: used.linkId,
      state: update(used.state, { type: "used-up", linkId: used.linkId }).state,
    },
    "no jobKey": withRecipient(),
  };
  for (const [name, { state, linkId }] of Object.entries(cases)) {
    const result = update(state, { type: "used-up", linkId });
    assert.equal(result.state, state, name);
    assert.deepEqual(result.effects, [], name);
  }
});

test("a request link added as used up is locked and not hosted from the start", () => {
  const link = createLink(ORIGIN);
  const add: SenderAction = { type: "add", link, name: "", jobKey: "key", usedUp: true };
  const { state } = run(initialSenderState, add);
  const recipient = findRecipient(state, link.linkId);
  assert.equal(recipient?.status, "failed");
  assert.equal(recipient?.error, CHECK_LIMIT);
  assert.equal(recipient?.locked, true);
  assert.deepEqual(hostedLinks(state), []);
});
