import assert from "node:assert/strict";
import { test } from "node:test";
import { emailedFragment, LINK_ID_PATTERN, type ServerMessage } from "@fidant/protocol";
import { bundleOf } from "./bundle.ts";
import { encodeFields, type Field } from "./form.ts";
import { FORM_PADDED_BYTES, MAX_CHUNK_BYTES, padJson } from "./frames.ts";
import { createLink } from "./link.ts";
import type { OpenPath } from "./peer.ts";
import { createRequest, joinRequest, parseRequestLink } from "./request.ts";
import {
  type Capability,
  createSenderController,
  RECEIPT_PATH_MS,
  type RelayPolicy,
  type SenderController,
  type SenderControllerOptions,
  type SenderEvent,
  type SenderPayload,
} from "./sender-controller.ts";
import {
  acceptingChannel,
  type FakePeer,
  type Fakes,
  fakes,
  hasTurn,
  openInfo,
  receivingChannel,
  silentChannel,
} from "./sender-fakes.ts";
import {
  CHECK_DIFFERS,
  CHECK_EXPIRED,
  CHECK_LIMIT,
  CHECK_TIMEOUT_MS,
  LINK_CLOSED,
  RECIPIENT_OUTDATED,
  type Recipient,
  SENDER_OUTDATED,
  type SenderAction,
  TOO_SLOW,
  TOO_SMALL_FOR_TEXT,
  wentStraight,
} from "./sender-state.ts";
import type { SignalingClose } from "./signaling-client.ts";
import { MAX_TEXT_BYTES } from "./text-secret.ts";

const options = (f: ReturnType<typeof fakes>) => ({
  signaling: f.seams.connect({ url: "wss://fidant.test/signal", relayUrls: undefined }),
  origin: "https://fidant.test",
  payload: () => undefined,
  relay: "refused" as const,
  asks: false,
  createPeer: f.seams.createPeer,
  rtc: f.seams.rtc,
});

// Attempt IDs as the server makes them: 16 bytes in base64url.
const A1 = "AAAAAAAAAAAAAAAAAAAAAA";
const A2 = "BBBBBBBBBBBBBBBBBBBBBA";

const SERVERS = [
  { urls: ["stun:turn.example:3478"] },
  { urls: ["turn:turn.example:3478?transport=udp"], username: "u", credential: "c" },
];

const payload = (): SenderPayload => ({
  file: new File(["hello"], "file.txt"),
  sha256: Promise.resolve(new Uint8Array(32)),
  from: "",
});

/** What the controller reported, in order: its events, and each action it dispatched with the recipient after it. */
type Entry =
  | { kind: "event"; event: SenderEvent; recipient: Recipient | undefined; sent: number }
  | { kind: "change"; action: SenderAction; recipient: Recipient | undefined };

type Harness = Fakes & {
  controller: SenderController;
  log: Entry[];
  events: () => SenderEvent[];
  actions: () => SenderAction[];
  recipient: () => Recipient | undefined;
  /** Calls the controller's socket close listener, as the client does for its own close. */
  closeSocket: (info: SignalingClose) => void;
};

function start(
  t: { after: (fn: () => unknown) => void },
  overrides: Partial<SenderControllerOptions> & {
    relay?: RelayPolicy;
    capabilities?: Capability[];
  } = {},
): Harness {
  const f = fakes();
  const log: Entry[] = [];
  const base = f.seams.connect({ url: "wss://fidant.test/signal", relayUrls: undefined });
  const closeListeners: ((info: SignalingClose) => void)[] = [];
  const signaling = {
    ...base,
    onClose(listener: (info: SignalingClose) => void) {
      closeListeners.push(listener);
      return base.onClose(listener);
    },
  };
  const first = () => controller.state().recipients[0];
  const controller: SenderController = createSenderController({
    ...options(f),
    signaling,
    capabilities: [],
    ...overrides,
    onEvent: (event) => log.push({ kind: "event", event, recipient: first(), sent: f.sent.length }),
    onChange: (state, action) =>
      log.push({ kind: "change", action, recipient: state.recipients[0] }),
  });
  t.after(() => controller.close());
  return {
    ...f,
    controller,
    log,
    events: () => log.flatMap((e) => (e.kind === "event" ? [e.event] : [])),
    actions: () => log.flatMap((e) => (e.kind === "change" ? [e.action] : [])),
    recipient: first,
    closeSocket: (info) => {
      for (const listener of closeListeners) {
        listener(info);
      }
    },
  };
}

/** Lets pending promise callbacks and the signal key's WebCrypto derivation run. */
async function settle(turns = 20): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/**
 * Waits until the controller dispatched an action of `type`, for up to 5 s, as the fakes' `join`
 * does: the WebCrypto work before it can fall behind on a busy machine.
 */
async function dispatched(h: Harness, type: SenderAction["type"]): Promise<void> {
  const until = performance.now() + 5000;
  while (!typed(h, type) && performance.now() < until) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(typed(h, type), `${type} was dispatched`);
}

const typed = (h: Harness, type: SenderAction["type"]) => h.actions().some((a) => a.type === type);

/** Waits until the fakes made `count` peers, for a join the test sends itself. */
async function peersMade(h: Fakes, count: number): Promise<FakePeer> {
  const until = performance.now() + 5000;
  while (h.peers.length < count && performance.now() < until) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  const peer = h.peers[count - 1];
  assert.ok(peer, `peer ${count} was made`);
  return peer;
}

const joinedAction = (h: Harness) => h.actions().find((a) => a.type === "joined");

const added = (h: Harness) => {
  const linkId = h.controller.add("Ada");
  assert.ok(linkId);
  return linkId;
};

test("a request recipient sends the job's key first on each new attempt, and once per attempt", async (t) => {
  const madeAt: number[] = [];
  const h: Harness = start(t, {
    createPeer: (o) => {
      madeAt.push(h.sent.length);
      return h.seams.createPeer(o);
    },
  });
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const answer = await joinRequest(parsed);
  const linkId = h.controller.add("", { request: answer });
  assert.equal(linkId, request.linkId);
  h.open();
  const keySent = () =>
    h.sent.flatMap((m, i) =>
      m.t === "relay" && m.link === linkId && m.data === answer.jobKey ? [i] : [],
    );

  await h.join(linkId, A1);
  assert.deepEqual(h.sent.filter((m) => m.t === "relay").length, 1, "only the key so far");
  assert.ok((keySent()[0] ?? Infinity) < (madeAt[0] ?? -1), "the key goes before the peer starts");

  // The same attempt again sends no key.
  h.receive({ t: "joined", link: linkId, attempt: A1, iceServers: SERVERS, turn: false });
  await settle();
  assert.equal(keySent().length, 1);

  // A new attempt, once the first left, sends it again, first.
  h.receive({ t: "left", link: linkId });
  await h.join(linkId, A2);
  assert.equal(keySent().length, 2);
  assert.ok((keySent()[1] ?? Infinity) < (madeAt[1] ?? -1));
});

test("a plain recipient sends no key", async (t) => {
  const h = start(t);
  const linkId = added(h);
  h.open();
  await h.join(linkId, A1);
  assert.equal(h.sent.filter((m) => m.t === "relay").length, 0);
});

test("it hosts an added link once the socket opens", async () => {
  const f = fakes();
  const controller = createSenderController({ ...options(f), capabilities: [] });
  const linkId = controller.add("Ada");
  f.open();
  assert.deepEqual(f.sent.at(-1), { t: "host", links: [linkId], turn: false });
  await controller.close();
  assert.equal(f.closes(), 1);
});

// The relay policies.

for (const relay of ["refused", "on-stall"] as const) {
  test(`relay ${relay}: hosts with turn false, joins without allowRelay, and a server's turn gets no TURN server`, async (t) => {
    const h = start(t, { relay });
    h.open();
    const linkId = added(h);
    assert.deepEqual(h.sent.at(-1), { t: "host", links: [linkId], turn: false });
    h.receive({ t: "joined", link: linkId, attempt: A1, iceServers: SERVERS, turn: true });
    const peer = await peersMade(h, 1);
    assert.deepEqual(
      { ...joinedAction(h), iceServers: undefined },
      {
        type: "joined",
        linkId,
        attempt: A1,
        iceServers: undefined,
        turn: true,
        allowRelay: false,
        restarts: false,
      },
    );
    assert.equal(hasTurn(peer.iceServers), false);
    assert.equal(peer.relayAllowed, false);
    assert.equal(h.recipient()?.turn, false);
  });
}

test("relay allowed: hosts with turn true, joins with allowRelay, and the first attempt gets TURN", async (t) => {
  const h = start(t, { relay: "allowed" });
  h.open();
  const linkId = added(h);
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [linkId], turn: true });
  const peer = await h.join(linkId, A1);
  const joined = joinedAction(h);
  assert.equal(joined?.type === "joined" && joined.allowRelay, true);
  assert.equal(hasTurn(peer.iceServers), true);
  assert.equal(peer.relayAllowed, true);
  assert.equal(h.recipient()?.turn, true);
});

test("relay allowed, but the one offered is down or not named by this build: the peer still says it is allowed, and its use ends nothing", async (t) => {
  const h = start(t, { relay: "allowed" });
  h.open();
  const linkId = added(h);
  // As the signaling client hands it on without the relays the pages don't name.
  const iceServers = SERVERS.slice(0, 1);
  h.receive({ t: "joined", link: linkId, attempt: A1, iceServers, turn: false });
  const peer = await peersMade(h, 1);
  assert.equal(peer.relayAllowed, true);
  // The recipient's own relay, which this side doesn't know.
  peer.onPath?.("relay");
  assert.equal(peer.closed, false);
  assert.equal(h.recipient()?.path, "relay");
  assert.deepEqual(h.sent.at(-1), { t: "path", link: linkId, path: "relay" });
});

test("relay refused without asks: a stall sends nothing, keeps the attempt and only marks it", async (t) => {
  const h = start(t, { relay: "refused", asks: false });
  h.open();
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  h.receive({ t: "turn-up", link: linkId, attempt: A1 });
  const before = h.sent.length;
  peer.onSetupStalled?.();
  assert.deepEqual(h.actions().at(-1), {
    type: "stalled",
    linkId,
    allowRelay: false,
    noAsk: true,
  });
  assert.deepEqual(h.sent.slice(before), []);
  assert.equal(peer.closed, false);
  assert.equal(h.recipient()?.status, "connecting");
  assert.equal(h.recipient()?.stalled, true);
  assert.equal(h.recipient()?.ask, undefined);
});

test("relay refused with asks: a stall reports the path failed, closes the attempt and asks", async (t) => {
  const h = start(t, { relay: "refused", asks: true });
  h.open();
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  h.receive({ t: "turn-up", link: linkId, attempt: A1 });
  const before = h.sent.length;
  peer.onSetupStalled?.();
  assert.deepEqual(h.actions().at(-1), { type: "stalled", linkId, allowRelay: false });
  assert.deepEqual(h.sent.slice(before), [{ t: "path", link: linkId, path: "failed" }]);
  assert.equal(peer.closed, true);
  assert.equal(h.recipient()?.status, "waiting");
  assert.equal(h.recipient()?.ask, A1);

  const allowed = h.sent.length;
  h.controller.allow(linkId);
  assert.deepEqual(h.sent.slice(allowed), [
    { t: "host", links: [linkId], turn: false, turnLinks: [linkId] },
    { t: "refuse", link: linkId, attempt: A1, reason: "turn" },
  ]);
  // The grant is the link's, so a box that is ticked and unticked again doesn't take it back.
  h.controller.setRelay(true);
  h.controller.setRelay(false);
  const second = await h.join(linkId, A2);
  assert.deepEqual([peer.relayAllowed, second.relayAllowed], [false, true]);
  const other = added(h);
  assert.equal((await h.join(other, A1)).relayAllowed, false, "nor give it to another link");
});

for (const asks of [false, true]) {
  test(`relay on-stall, asks ${asks ? "on" : "off"}: a stall grants the link at once and refuses the attempt with turn`, async (t) => {
    const h = start(t, { relay: "on-stall", asks });
    h.open();
    const linkId = added(h);
    const first = await h.join(linkId, A1);
    h.receive({ t: "turn-up", link: linkId, attempt: A1 });
    const before = h.sent.length;
    first.onSetupStalled?.();
    assert.deepEqual(h.actions().at(-1), {
      type: "stalled",
      linkId,
      allowRelay: true,
      ...(!asks && { noAsk: true }),
    });
    assert.deepEqual(h.sent.slice(before), [
      { t: "path", link: linkId, path: "failed" },
      { t: "host", links: [linkId], turn: false, turnLinks: [linkId] },
      { t: "refuse", link: linkId, attempt: A1, reason: "turn" },
    ]);
    assert.equal(first.closed, true);
    assert.equal(h.recipient()?.ask, undefined);
    const second = await h.join(linkId, A2);
    assert.equal(hasTurn(second.iceServers), true, "the granted link's next attempt has TURN");
    assert.deepEqual([first.relayAllowed, second.relayAllowed], [false, true]);
  });
}

for (const asks of [false, true]) {
  test(`relay allowed, asks ${asks ? "on" : "off"}: a stall sends nothing and keeps the attempt`, async (t) => {
    const h = start(t, { relay: "allowed", asks });
    h.open();
    const linkId = added(h);
    const peer = await h.join(linkId, A1);
    h.receive({ t: "turn-up", link: linkId, attempt: A1 });
    const before = h.sent.length;
    peer.onSetupStalled?.();
    assert.deepEqual(h.actions().at(-1), {
      type: "stalled",
      linkId,
      allowRelay: true,
      ...(!asks && { noAsk: true }),
    });
    assert.deepEqual(h.sent.slice(before), []);
    assert.equal(peer.closed, false);
    assert.equal(h.recipient()?.status, "connecting");
    assert.equal(h.recipient()?.ask, undefined);
  });
}

// The "restarts" capability.

/** Joins `a1` and opens its channel with a transfer that stays in flight: the recipient is offered. */
async function offered(h: Harness, info = openInfo()): Promise<{ linkId: string; peer: FakePeer }> {
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  peer.onOpen?.(silentChannel(), info);
  await settle();
  assert.equal(h.recipient()?.status, "offered");
  return { linkId, peer };
}

test("with restarts, joins say nothing of restarts and a join again on the open attempt restarts ICE", async (t) => {
  const h = start(t, { capabilities: ["restarts"], payload });
  h.open();
  const { linkId, peer } = await offered(h);
  const joined = joinedAction(h);
  assert.ok(joined?.type === "joined");
  assert.equal("restarts" in joined, false);

  const before = h.sent.length;
  h.receive({ t: "joined", link: linkId, attempt: A1, iceServers: SERVERS, turn: false });
  await settle();
  assert.equal(peer.rejoins, 1);
  assert.equal(h.peers.length, 1, "no new peer");
  assert.equal(peer.closed, false);
  assert.deepEqual(h.sent.slice(before), []);
  assert.equal(h.recipient()?.status, "offered");
});

test("with restarts, the sender's own peer dropping once the channel opened is a plain drop", async (t) => {
  const h = start(t, { capabilities: ["restarts"], payload });
  h.open();
  const { linkId, peer } = await offered(h);
  const before = h.sent.length;
  peer.onClose?.("connection-failed");
  assert.deepEqual(h.actions().at(-1), { type: "dropped", linkId });
  assert.deepEqual(h.sent.slice(before), [
    { t: "refuse", link: linkId, attempt: A1, reason: "drop" },
  ]);
  assert.equal(h.recipient()?.status, "waiting");
});

test("without restarts, joins say restarts false and a join again while connecting calls no rejoined", async (t) => {
  const h = start(t, { capabilities: [] });
  h.open();
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  const joined = joinedAction(h);
  assert.equal(joined?.type === "joined" && joined.restarts, false);

  h.receive({ t: "joined", link: linkId, attempt: A1, iceServers: SERVERS, turn: false });
  await settle();
  assert.equal(peer.rejoins, 0);
  assert.equal(h.peers.length, 1);
  assert.equal(h.recipient()?.status, "connecting");
});

test("without restarts, a join again once the channel opened ends the attempt as a new one, without rejoined", async (t) => {
  const h = start(t, { capabilities: [], payload });
  h.open();
  const { linkId, peer } = await offered(h);
  const before = h.sent.length;
  h.receive({ t: "joined", link: linkId, attempt: A1, iceServers: SERVERS, turn: false });
  await settle();
  assert.equal(peer.rejoins, 0);
  assert.equal(peer.closed, true);
  assert.deepEqual(h.sent.slice(before), [
    { t: "refuse", link: linkId, attempt: A1, reason: "turn" },
  ]);
  assert.equal(h.recipient()?.status, "waiting");
});

test("without restarts, the sender's own peer dropping once the channel opened asks for a new attempt", async (t) => {
  const h = start(t, { capabilities: [], payload });
  h.open();
  const { linkId, peer } = await offered(h);
  const before = h.sent.length;
  peer.onClose?.("connection-failed");
  assert.deepEqual(h.actions().at(-1), { type: "dropped", linkId, rejoin: true });
  assert.deepEqual(h.sent.slice(before), [
    { t: "refuse", link: linkId, attempt: A1, reason: "turn" },
  ]);
});

// The events.

test("socket-open comes before the host it sends", (t) => {
  const h = start(t);
  const linkId = added(h);
  h.open();
  const entry = h.log.find((e) => e.kind === "event");
  assert.deepEqual(entry?.kind === "event" && entry.event, { type: "socket-open" });
  assert.equal(entry?.kind === "event" && entry.sent, 0, "nothing sent before the event");
  assert.deepEqual(h.sent, [{ t: "host", links: [linkId], turn: false }]);
});

test("socket-closed by the network carries its code and comes before the server is lost", async (t) => {
  const h = start(t);
  h.open();
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  h.drop(4001);
  const index = h.log.findIndex((e) => e.kind === "event" && e.event.type === "socket-closed");
  const entry = h.log[index];
  assert.ok(entry?.kind === "event");
  assert.deepEqual(entry.event, { type: "socket-closed", code: 4001, byClient: false });
  assert.equal(entry.recipient?.status, "connecting", "the recipient is as it was at the event");
  const lost = h.log.findIndex((e) => e.kind === "change" && e.action.type === "server-lost");
  assert.ok(lost > index, "server-lost after the event");
  assert.equal(h.recipient()?.status, "waiting");
  assert.equal(peer.closed, true);
});

test("socket-closed by the client carries byClient and loses nothing", async (t) => {
  const h = start(t);
  h.open();
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  const changes = h.actions().length;
  h.closeSocket({ code: 1000, byClient: true });
  assert.deepEqual(h.events().at(-1), { type: "socket-closed", code: 1000, byClient: true });
  assert.equal(h.actions().length, changes, "no action");
  assert.equal(h.recipient()?.status, "connecting");
  assert.equal(peer.closed, false);
});

test("peer-closed carries the reason and the error's name, never its detail, before the drop", async (t) => {
  const h = start(t);
  h.open();
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  peer.onClose?.(
    "connection-failed",
    "a=candidate:1 1 udp 2122260223 192.0.2.1 54400",
    "OperationError",
  );
  const index = h.log.findIndex((e) => e.kind === "event" && e.event.type === "peer-closed");
  const entry = h.log[index];
  assert.ok(entry?.kind === "event");
  assert.deepEqual(entry.event, {
    type: "peer-closed",
    linkId,
    reason: "connection-failed",
    name: "OperationError",
  });
  assert.equal(entry.recipient?.status, "connecting");
  assert.ok(
    h.log.findIndex((e) => e.kind === "change" && e.action.type === "dropped") > index,
    "the drop after the event",
  );
  assert.equal(JSON.stringify(h.log).includes("candidate"), false, "the detail goes nowhere");

  const second = await h.join(linkId, A2);
  second.onClose?.("channel-closed");
  assert.deepEqual(
    h
      .events()
      .filter((e) => e.type === "peer-closed")
      .at(-1),
    { type: "peer-closed", linkId, reason: "channel-closed" },
  );
});

test("path is sent once and reported on every read, before the path action", async (t) => {
  const h = start(t, { payload });
  h.open();
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  peer.onOpen?.(silentChannel(), openInfo("direct"));
  await settle();
  assert.deepEqual(
    h.sent.filter((m) => m.t === "path"),
    [{ t: "path", link: linkId, path: "direct" }],
  );
  const index = h.log.findIndex((e) => e.kind === "event" && e.event.type === "path");
  assert.deepEqual(
    h.events().filter((e) => e.type === "path"),
    [{ type: "path", linkId, path: "direct" }],
  );
  const action = h.log.findIndex((e) => e.kind === "change" && e.action.type === "path");
  assert.ok(action > index, "the path action after the event");
  assert.equal(h.recipient()?.path, "direct");

  // A read after a recovery is reported, but not sent again.
  peer.onPath?.("stun");
  assert.deepEqual(
    h.events().filter((e) => e.type === "path"),
    [
      { type: "path", linkId, path: "direct" },
      { type: "path", linkId, path: "stun" },
    ],
  );
  peer.onClose?.("connection-failed");
  assert.equal(
    h.sent.filter((m) => m.t === "path").length,
    1,
    "a later failure sends no second path",
  );
});

test("an unknown path is reported and clears the route, and sends nothing until one is known", async (t) => {
  const h = start(t, { payload });
  h.open();
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  peer.onOpen?.(silentChannel(), { ...openInfo(), path: Promise.resolve(undefined) });
  await settle();
  const paths = () => h.sent.filter((m) => m.t === "path");
  assert.deepEqual(paths(), []);
  assert.deepEqual(
    h.events().filter((e) => e.type === "path"),
    [{ type: "path", linkId, path: undefined }],
  );
  assert.equal(h.recipient()?.path, undefined);
  peer.onPath?.("stun");
  assert.deepEqual(paths(), [{ t: "path", link: linkId, path: "stun" }]);
  assert.equal(h.recipient()?.path, "stun");
});

test("a connection that opened with an unknown path and then failed isn't reported as failed", async (t) => {
  const h = start(t, { payload });
  h.open();
  const { peer } = await offered(h, { ...openInfo(), path: Promise.resolve(undefined) });
  peer.onClose?.("connection-failed");
  assert.deepEqual(
    h.sent.filter((m) => m.t === "path"),
    [],
  );
});

test("an ACCEPT past the start of the file continues a relayed transfer, and one at the start doesn't", async (t) => {
  for (const [offset, shown] of [
    [MAX_CHUNK_BYTES, "relay"],
    [0, "direct"],
  ] as const) {
    const h = start(t, {
      relay: "allowed",
      payload: () => ({
        ...payload(),
        file: new File([new Uint8Array(3 * MAX_CHUNK_BYTES)], "file.txt"),
      }),
    });
    h.open();
    const linkId = added(h);
    const secret = secretOf(h);
    const first = await h.join(linkId, A1);
    first.onOpen?.(acceptingChannel(secret, A1), openInfo("relay"));
    await dispatched(h, "accepted");
    first.onClose?.("channel-closed");
    const second = await h.join(linkId, A2);
    second.onOpen?.(acceptingChannel(secret, A2, 0, offset), openInfo("direct"));
    const until = performance.now() + 5000;
    while (h.recipient()?.status !== "receiving" && performance.now() < until) {
      await settle(1);
    }
    assert.equal(h.recipient()?.path, shown);
  }
});

/** The payload of a small file, with its real checksum. */
async function smallFile(): Promise<() => SenderPayload> {
  const file = bundleOf([new File(["hello"], "file.txt")]);
  const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
  return () => ({ file, from: "", sha256: Promise.resolve(sum) });
}

test("a delivery reads its route once more at the receipt", async (t) => {
  for (const now of ["direct", "relay", undefined] as const) {
    const h = start(t, { relay: "allowed", payload: await smallFile() });
    h.open();
    const peer = await h.join(added(h), A1);
    peer.now = now;
    peer.onOpen?.(receivingChannel(secretOf(h), A1), openInfo("direct"));
    await dispatched(h, "receipt");
    const recipient = h.recipient();
    assert.equal(recipient?.status, "delivered");
    assert.equal(recipient && wentStraight(recipient), now === "direct", now);
    assert.equal(recipient?.path, now ?? "direct", "a read that fails keeps the route shown");
    assert.equal(h.events().filter((e) => e.type === "path").length, 1, "no path of its own");
  }
});

for (const [name, straight, overrides, happen] of [
  [
    "the channel closes",
    true,
    { capabilities: ["restarts"] },
    (_h, p) => p.onClose("channel-closed"),
  ],
  ["the CLI's channel closes", true, {}, (_h, p) => p.onClose("channel-closed")],
  [
    "the recipient of the CLI joins again",
    true,
    {},
    (h, p) =>
      h.receive({
        t: "joined",
        link: p.linkId,
        attempt: A1,
        iceServers: SERVERS,
        turn: false,
      }),
  ],
  ["the recipient leaves", true, {}, (h, p) => h.receive({ t: "left", link: p.linkId })],
  ["it moves to a relay the sender refused", false, {}, (_h, p) => p.onPath?.("relay")],
] as [string, boolean, Parameters<typeof start>[1], (h: Harness, peer: FakePeer) => void][]) {
  test(`a receipt that is in decides the delivery: ${name} while its route is read`, async (t) => {
    for (const reads of ["the first read", "the last read"]) {
      const h = start(t, { payload: await smallFile(), ...overrides });
      h.open();
      const peer = await h.join(added(h), A1);
      const read = Promise.withResolvers<OpenPath>();
      const first = reads === "the first read";
      peer.now = first ? "direct" : read.promise;
      const info = openInfo("direct");
      peer.onOpen?.(
        receivingChannel(secretOf(h), A1),
        first ? { ...info, path: read.promise } : info,
      );
      await dispatched(h, "receipt-in");
      await settle();
      happen(h, peer);
      await settle();
      assert.equal(h.recipient()?.status, "receiving", reads);
      read.resolve("direct");
      await dispatched(h, "receipt");
      const recipient = h.recipient();
      assert.equal(recipient?.status, "delivered", reads);
      assert.equal(recipient?.error, undefined, reads);
      assert.equal(recipient && wentStraight(recipient), straight, reads);
      assert.deepEqual(
        h.sent.filter((m) => m.t === "refuse"),
        [],
        reads,
      );
    }
  });
}

test("a route that can't be read holds a delivery up for a few seconds at most", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = start(t, { payload: await smallFile() });
  h.open();
  const peer = await h.join(added(h), A1);
  peer.now = new Promise(() => {});
  peer.onOpen?.(receivingChannel(secretOf(h), A1), openInfo("direct"));
  for (const end = Date.now() + 5000; Date.now() < end && !typed(h, "receipt-in"); ) {
    t.mock.timers.tick(1);
    await settle(1);
  }
  t.mock.timers.tick(RECEIPT_PATH_MS - 1);
  await settle();
  assert.equal(h.recipient()?.status, "receiving");
  t.mock.timers.tick(1);
  await settle();
  const recipient = h.recipient();
  assert.equal(recipient?.status, "delivered");
  assert.equal(recipient && wentStraight(recipient), false);
});

test("a receipt whose link was removed and added again doesn't deliver the new attempt", async (t) => {
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const answer = await joinRequest(parsed);
  const h = start(t, { payload: await smallFile() });
  const add = () => assert.ok(h.controller.add("", { request: answer }));
  add();
  h.open();
  const read = Promise.withResolvers<OpenPath>();
  const first = await h.join(request.linkId, A1);
  first.now = read.promise;
  first.onOpen?.(receivingChannel(answer.link.secret, A1), openInfo("direct"));
  await dispatched(h, "receipt-in");
  h.controller.remove(request.linkId);
  add();
  const second = await h.join(request.linkId, A2);
  second.onOpen?.(acceptingChannel(answer.link.secret, A2), openInfo("direct"));
  for (const end = Date.now() + 5000; Date.now() < end && h.recipient()?.status !== "receiving"; ) {
    await settle(1);
  }
  read.resolve("direct");
  await settle();
  assert.equal(h.recipient()?.status, "receiving");
});

test("a request link removed after a relayed part and added again never says that it went straight", async (t) => {
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const answer = await joinRequest(parsed);
  for (const [path, expected] of [
    ["relay", true],
    ["unread", true],
    ["direct", undefined],
  ] as const) {
    const h = start(t, { relay: "allowed", payload });
    const add = () => assert.ok(h.controller.add("", { request: answer }));
    add();
    h.open();
    const peer = await h.join(request.linkId, A1);
    peer.onOpen?.(
      acceptingChannel(answer.link.secret, A1),
      path === "unread" ? { ...openInfo(), path: new Promise(() => {}) } : openInfo(path),
    );
    await dispatched(h, "accepted");
    h.controller.remove(request.linkId);
    add();
    assert.equal(h.recipient()?.unsure, expected, path);
  }
});

test("a path read while the socket is down is sent at the next read", async (t) => {
  const h = start(t, { payload });
  h.open();
  const { linkId, peer } = await offered(h, { ...openInfo(), path: Promise.resolve(undefined) });
  const paths = () => h.sent.filter((m) => m.t === "path");
  h.drop();
  peer.onPath?.("direct");
  assert.deepEqual(paths(), []);
  h.open();
  peer.onPath?.("direct");
  peer.onPath?.("direct");
  assert.deepEqual(paths(), [{ t: "path", link: linkId, path: "direct" }]);
});

test("a path read after another attempt started is not sent, as it would count for that one", async (t) => {
  const h = start(t, { payload });
  h.open();
  const linkId = added(h);
  const first = await h.join(linkId, A1);
  let read: (path: OpenPath) => void = () => {};
  first.onOpen?.(silentChannel(), {
    ...openInfo(),
    path: new Promise((resolve) => {
      read = resolve;
    }),
  });
  first.onClose?.("connection-failed");
  await h.join(linkId, A2);
  read("stun");
  await settle();
  assert.deepEqual(
    h.sent.filter((m) => m.t === "path"),
    [],
  );
});

test("a relay added and a connection the controller closes are reported", async (t) => {
  const h = start(t, { payload });
  h.open();
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  peer.onRelayAdded?.();
  h.controller.remove(linkId);
  assert.deepEqual(
    h.events().filter((e) => e.type === "relay-added" || e.type === "connection-closed"),
    [
      { type: "relay-added", linkId },
      { type: "connection-closed", linkId },
    ],
  );
});

test("timeout reports the path failed and comes before the timeout action", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = start(t, { setupTimeoutMs: 50 });
  h.open();
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  t.mock.timers.tick(49);
  assert.equal(
    h.events().some((e) => e.type === "timeout"),
    false,
  );
  const before = h.sent.length;
  t.mock.timers.tick(1);
  const index = h.log.findIndex((e) => e.kind === "event" && e.event.type === "timeout");
  const entry = h.log[index];
  assert.ok(entry?.kind === "event");
  assert.deepEqual(entry.event, { type: "timeout", linkId });
  assert.equal(entry.recipient?.status, "connecting");
  assert.equal(entry.sent, before + 1, "the failed path went out before the event");
  assert.deepEqual(h.sent.slice(before), [
    { t: "path", link: linkId, path: "failed" },
    { t: "refuse", link: linkId, attempt: A1, reason: "drop" },
  ]);
  assert.ok(
    h.log.findIndex((e) => e.kind === "change" && e.action.type === "timeout") > index,
    "the timeout action after the event",
  );
  assert.equal(peer.closed, true);
});

test("server-error carries the code, before already-hosted hosts again", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = start(t, { rehostAfterMs: 20 });
  h.open();
  const linkId = added(h);
  const before = h.sent.length;
  h.receive({ t: "error", code: "already-hosted" } as ServerMessage);
  assert.deepEqual(h.events().at(-1), { type: "server-error", code: "already-hosted" });
  assert.deepEqual(h.sent.slice(before), [], "nothing hosts at once");
  t.mock.timers.tick(20);
  assert.deepEqual(h.sent.slice(before), [{ t: "host", links: [linkId], turn: false }]);
});

for (const [restarts, reason] of [
  [true, "drop"],
  [false, "turn"],
] as const) {
  test(`a link whose attempt ended while the socket was down is taken back, hosted and freed with ${reason}`, async (t) => {
    const h = start(t, { payload, capabilities: restarts ? ["restarts"] : [] });
    h.open();
    const linkId = added(h);
    const peer = await h.join(linkId, A1);
    peer.onOpen?.(silentChannel(), openInfo("direct"));
    await dispatched(h, "channel-open");
    h.receive({ t: "resume", link: linkId, attempt: A1, token: "one" });
    h.drop();
    peer.onClose?.("connection-closed", undefined, undefined);
    assert.equal(h.recipient()?.status, "waiting");
    const before = h.sent.length;
    h.open();
    assert.deepEqual(h.sent.slice(before), [
      { t: "resume", link: linkId, attempt: A1, token: "one" },
    ]);
    h.receive({ t: "resume", link: linkId, attempt: A1, token: "two" });
    assert.deepEqual(h.sent.slice(before + 1), [
      { t: "host", links: [linkId], turn: false },
      { t: "refuse", link: linkId, attempt: A1, reason },
    ]);
    // The next recipient gets through, and the ended attempt's token is not sent again.
    await h.join(linkId, A2);
    h.drop();
    const after = h.sent.length;
    h.open();
    assert.deepEqual(h.sent.slice(after), [{ t: "host", links: [linkId], turn: false }]);
  });
}

test("a recipient that asked again on an ended attempt hears only the refusal the attempt ended with", async (t) => {
  const h = start(t, { payload });
  h.open();
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  peer.onOpen?.(silentChannel(), openInfo("direct"));
  await dispatched(h, "channel-open");
  h.receive({ t: "resume", link: linkId, attempt: A1, token: "one" });
  const other = h.controller.add("Bo");
  assert.ok(other);
  // Recipients make their attempt IDs, so two links can have the same one.
  const otherPeer = await h.join(other, A1);
  h.receive({ t: "resume", link: other, attempt: A1, token: "two" });
  h.drop();
  peer.onClose?.("connection-failed", undefined, undefined);
  h.open();
  const before = h.sent.length;
  h.receive({ t: "resume", link: linkId, attempt: A1, token: "three" });
  h.receive({ t: "joined", link: linkId, attempt: A1, iceServers: [], turn: false });
  assert.deepEqual(h.sent.slice(before), [], "nothing before the last answer");
  otherPeer.onClose?.("connection-failed", undefined, undefined);
  assert.deepEqual(h.sent.splice(before), [{ t: "path", link: other, path: "failed" }]);
  h.receive({ t: "resume", link: other, attempt: A1, token: "four" });
  assert.deepEqual(h.sent.slice(before), [
    { t: "host", links: [linkId, other], turn: false },
    { t: "refuse", link: linkId, attempt: A1, reason: "turn" },
    { t: "refuse", link: other, attempt: A1, reason: "drop" },
  ]);
});

/** A link whose attempt A1 is armed with the token "one". */
async function armedLink(h: Harness, linkId = added(h), channel = silentChannel()) {
  const peer = await h.join(linkId, A1);
  peer.onOpen?.(channel, openInfo("direct"));
  await dispatched(h, "channel-open");
  h.receive({ t: "resume", link: linkId, attempt: A1, token: "one" });
  return { linkId, peer };
}

/** Opens the next socket, answers the `resume` it sends with `token`, and returns what follows. */
function takeBack(h: Harness, linkId: string, sent: string, token?: string) {
  const before = h.sent.length;
  h.open();
  assert.deepEqual(h.sent.slice(before), [{ t: "resume", link: linkId, attempt: A1, token: sent }]);
  h.receive({ t: "resume", link: linkId, attempt: A1, ...(token && { token }) });
  return h.sent.slice(before + 1);
}

test("a refused resume drops the refusal held for its link", async (t) => {
  const h = start(t, { payload });
  h.open();
  const { linkId, peer } = await armedLink(h);
  h.drop();
  peer.onClose?.("connection-closed", undefined, undefined);
  assert.deepEqual(takeBack(h, linkId, "one"), [{ t: "host", links: [linkId], turn: false }]);
});

test("a refusal that a second lost socket may have swallowed goes out again", async (t) => {
  const h = start(t, { payload });
  h.open();
  const { linkId, peer } = await armedLink(h);
  h.drop();
  peer.onClose?.("connection-closed", undefined, undefined);
  const freed = [
    { t: "host", links: [linkId], turn: false },
    { t: "refuse", link: linkId, attempt: A1, reason: "turn" },
  ];
  assert.deepEqual(takeBack(h, linkId, "one", "two"), freed);
  h.drop();
  assert.deepEqual(takeBack(h, linkId, "two", "three"), freed);
});

for (const [answer, freed] of [
  ["decline", true],
  ["take", false],
] as const) {
  test(`taken back after "${answer}", a link's recipient is ${freed ? "refused" : "left alone"}`, async (t) => {
    const h = start(t, { payload });
    h.open();
    const linkId = added(h);
    await armedLink(h, linkId, acceptingChannel(secretOf(h), A1, 1, 0, answer));
    h.drop();
    await dispatched(h, freed ? "declined" : "receipt");
    assert.equal(h.recipient()?.status, freed ? "declined" : "delivered");
    assert.deepEqual(takeBack(h, linkId, "one", "two"), [
      { t: "host", links: [linkId], turn: false },
      ...(freed ? [{ t: "refuse", link: linkId, attempt: A1, reason: "drop" }] : []),
    ]);
  });
}

test("a link removed and added again while the socket was down never starts its old attempt again", async (t) => {
  const h = start(t, { payload });
  h.open();
  const parsed = parseRequestLink((await createRequest("https://fidant.test")).url);
  assert.ok(parsed);
  const request = await joinRequest(parsed);
  const linkId = h.controller.add("", { request });
  assert.ok(linkId);
  await armedLink(h, linkId);
  h.drop();
  h.controller.remove(linkId);
  h.controller.add("", { request });
  const refusal = { t: "refuse", link: linkId, attempt: A1, reason: "drop" };
  assert.deepEqual(takeBack(h, linkId, "one", "two"), [
    { t: "host", links: [linkId], turn: false },
    refusal,
  ]);
  h.receive({ t: "joined", link: linkId, attempt: A1, iceServers: [], turn: false });
  assert.equal(h.recipient()?.status, "waiting");
  assert.deepEqual(h.sent.at(-1), refusal);
});

test("every host carries the controller's own owner, the same on each socket and in no event or state (0215)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = start(t, { rehostAfterMs: 20 });
  h.open();
  await h.join(added(h), A1);
  h.receive({ t: "error", code: "already-hosted" });
  t.mock.timers.tick(20);
  assert.equal(h.owners.length, 3);
  h.drop();
  h.open();
  assert.equal(h.owners.length, 4);
  const [owner = ""] = h.owners;
  assert.match(owner, LINK_ID_PATTERN);
  assert.deepEqual(new Set(h.owners), new Set([owner]));
  assert.ok(!JSON.stringify([h.log, h.controller.state()]).includes(owner));

  const other = start(t);
  other.open();
  assert.notEqual(other.owners[0], owner);
});

test("a server that refuses owner gets each later host without it, and keeps the grants (0215)", async (t) => {
  const h = start(t, { relay: "on-stall" });
  h.open();
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  h.receive({ t: "turn-up", link: linkId, attempt: A1 });
  peer.onSetupStalled?.();
  const granted = { t: "host", links: [linkId], turn: false, turnLinks: [linkId] };
  h.receive({ t: "error", code: "bad-message" });
  h.drop(1008);
  h.open();
  assert.deepEqual(h.sent.at(-1), granted);
  h.receive({ t: "error", code: "bad-message" });
  h.drop(1008);
  h.open();
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [linkId], turn: false });
  assert.deepEqual(h.owners.slice(-2), [undefined, undefined]);
});

test("server-error comes before a bad-message drops the grants", async (t) => {
  const h = start(t, { relay: "on-stall" });
  h.open();
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  h.receive({ t: "turn-up", link: linkId, attempt: A1 });
  peer.onSetupStalled?.();
  h.receive({ t: "error", code: "bad-message" } as ServerMessage);
  h.drop(1008);
  h.log.length = 0;
  h.open();
  h.receive({ t: "error", code: "bad-message" } as ServerMessage);
  const index = h.log.findIndex((e) => e.kind === "event" && e.event.type === "server-error");
  const entry = h.log[index];
  assert.ok(entry?.kind === "event");
  assert.deepEqual(entry.event, { type: "server-error", code: "bad-message" });
  assert.ok(
    h.log.findIndex((e) => e.kind === "change" && e.action.type === "grants-refused") > index,
  );
});

// The payload.

test("without a payload when the channel opens, the attempt opens and then drops", async (t) => {
  const h = start(t, { payload: () => undefined });
  h.open();
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  const before = h.sent.length;
  peer.onOpen?.(silentChannel(), openInfo());
  assert.deepEqual(
    h
      .actions()
      .slice(-2)
      .map((a) => a.type),
    ["channel-open", "dropped"],
  );
  assert.deepEqual(h.actions().at(-1), { type: "dropped", linkId });
  assert.deepEqual(h.sent.slice(before), [
    { t: "refuse", link: linkId, attempt: A1, reason: "drop" },
  ]);
  assert.equal(peer.closed, true);
  assert.equal(h.recipient()?.status, "waiting");
});

// Server messages against the signals relayed before them.

test("a left waits for the signal relayed before it, which may say the recipient's page is older", async (t) => {
  let release: () => void = () => {};
  const handled = new Promise<void>((resolve) => {
    release = resolve;
  });
  const h: Harness = start(t, {
    createPeer: (peerOptions) => {
      const peer = h.seams.createPeer(peerOptions);
      const record = h.peers.at(-1);
      // The relayed marker names another version, and the peer closes once it has opened it.
      peer.handleRelay = async () => {
        await handled;
        if (!record?.closed) {
          peerOptions.onClose?.("peer-outdated");
        }
      };
      return peer;
    },
  });
  h.open();
  const linkId = added(h);
  await h.join(linkId, A1);
  h.receive({ t: "relay", link: linkId, data: "sealed" });
  h.receive({ t: "left", link: linkId });
  await settle();
  assert.equal(
    h.actions().some((a) => a.type === "left"),
    false,
    "the left waits for the relayed signal",
  );
  release();
  await settle();
  const types = h.actions().map((a) => a.type);
  assert.ok(types.includes("outdated"), "the relayed signal was handled");
  assert.ok(
    !types.includes("left") || types.indexOf("left") > types.indexOf("outdated"),
    "the left comes after it",
  );
  assert.equal(h.recipient()?.error, RECIPIENT_OUTDATED);
});

for (const [settles, handleRelay] of [
  ["is applied", () => Promise.resolve()],
  ["fails", () => Promise.reject(new Error("bad signal"))],
] as const) {
  test(`a left after a relayed signal that ${settles} still sends the link back to waiting`, async (t) => {
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", onRejection);
    t.after(() => process.off("unhandledRejection", onRejection));
    const h: Harness = start(t, {
      createPeer: (peerOptions) => {
        const peer = h.seams.createPeer(peerOptions);
        peer.handleRelay = handleRelay;
        return peer;
      },
    });
    h.open();
    const linkId = added(h);
    await h.join(linkId, A1);
    h.receive({ t: "relay", link: linkId, data: "sealed" });
    h.receive({ t: "left", link: linkId });
    await settle();
    assert.equal(h.actions().at(-1)?.type, "left");
    assert.equal(h.recipient()?.status, "waiting");
    assert.deepEqual(rejections, []);
  });
}

test("a joined applies a left still waiting on a relayed signal first", async (t) => {
  const h: Harness = start(t, {
    createPeer: (peerOptions) => {
      const peer = h.seams.createPeer(peerOptions);
      peer.handleRelay = () => new Promise<void>(() => {});
      return peer;
    },
  });
  h.open();
  const linkId = added(h);
  await h.join(linkId, A1);
  h.receive({ t: "relay", link: linkId, data: "sealed" });
  h.receive({ t: "left", link: linkId });
  await h.join(linkId, A2);
  const types = h.actions().map((a) => a.type);
  assert.deepEqual(types.slice(-2), ["left", "joined"]);
  assert.equal(h.recipient()?.attempt, A2);
});

test("a signal key that fails drops the attempt", async (t) => {
  t.mock.method(crypto.subtle, "importKey", () => Promise.reject(new Error("no key")));
  const h = start(t);
  h.open();
  const linkId = added(h);
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => rejections.push(reason);
  process.on("unhandledRejection", onRejection);
  t.after(() => process.off("unhandledRejection", onRejection));
  h.receive({ t: "joined", link: linkId, attempt: A1, iceServers: SERVERS, turn: false });
  await settle();
  assert.equal(h.peers.length, 0, "no peer without a signal key");
  assert.deepEqual(
    h.events().filter((e) => e.type === "signal-key-failed"),
    [{ type: "signal-key-failed", linkId }],
  );
  assert.deepEqual(h.actions().at(-1), { type: "dropped", linkId });
  assert.deepEqual(h.sent.at(-1), { t: "refuse", link: linkId, attempt: A1, reason: "drop" });
  assert.deepEqual(rejections, []);
});

// The safety number.

const checked = (h: Harness) => {
  const linkId = h.controller.add("Ada", { check: true });
  assert.ok(linkId);
  return linkId;
};

const secretOf = (h: Harness) => {
  const secret = h.recipient()?.secret;
  assert.ok(secret);
  return secret;
};

test("a check link's peer is made with check on, a plain link's with it off", async (t) => {
  const h = start(t, { capabilities: ["check"] });
  h.open();
  const linkId = checked(h);
  assert.equal((await h.join(linkId, A1)).check, true);
  const plain = h.controller.add("Bo");
  assert.ok(plain);
  assert.equal((await h.join(plain, A1)).check, false);
});

test("a check link needs the check capability", (t) => {
  const h = start(t);
  assert.throws(() => h.controller.add("Ada", { check: true }));
  assert.equal(h.controller.state().recipients.length, 0);
});

test("the safety number is reported for the link's current connection only", async (t) => {
  const h = start(t, { capabilities: ["check"], payload });
  h.open();
  const linkId = checked(h);
  const peer = await h.join(linkId, A1);
  peer.onOpen?.(silentChannel(), openInfo("direct", 65536, "123 456"));
  await settle();
  assert.deepEqual(
    h.events().filter((e) => e.type === "check-number"),
    [{ type: "check-number", linkId, number: "123 456" }],
  );
  assert.equal(h.recipient()?.status, "checking");

  const second = h.controller.add("Bo", { check: true });
  assert.ok(second);
  const late = await h.join(second, A1);
  let give: (number: string) => void = () => {};
  const number = new Promise<string>((resolve) => {
    give = resolve;
  });
  late.onOpen?.(silentChannel(), { ...openInfo("direct", 65536, "x"), checkNumber: number });
  h.controller.remove(second);
  give("654 321");
  await settle();
  assert.equal(
    h.events().some((e) => e.type === "check-number" && e.linkId === second),
    false,
  );
});

test("both confirming the safety number checks the link, then offers the file", async (t) => {
  const h = start(t, { capabilities: ["check"], payload });
  h.open();
  const linkId = checked(h);
  const peer = await h.join(linkId, A1);
  peer.onOpen?.(
    acceptingChannel(secretOf(h), A1, 0, 0, "accept", true),
    openInfo("direct", 65536, "1"),
  );
  await settle();
  assert.equal(h.recipient()?.status, "checking", "nothing goes on before the sender confirms");
  h.controller.confirm(linkId, true, "1");
  await dispatched(h, "accepted");
  const entry = h.log.find((e) => e.kind === "change" && e.action.type === "checked");
  assert.ok(entry?.kind === "change");
  assert.deepEqual(entry.action, { type: "checked", linkId });
  assert.equal(entry.recipient?.status, "offered");
  assert.deepEqual(
    h
      .actions()
      .map((a) => a.type)
      .filter((type) => ["channel-open", "checked", "accepted"].includes(type)),
    ["channel-open", "checked", "accepted"],
  );
});

test("an answer counts only for the number the link's current connection reported", async (t) => {
  const h = start(t, { capabilities: ["check"], payload });
  h.open();
  const linkId = checked(h);
  const first = await h.join(linkId, A1);
  first.onOpen?.(silentChannel(), openInfo("direct", 65536, "111 111"));
  await settle();
  first.onClose?.("channel-closed");
  await settle();
  const second = await h.join(linkId, A2);
  let give: (number: string) => void = () => {};
  const number = new Promise<string>((resolve) => {
    give = resolve;
  });
  second.onOpen?.(acceptingChannel(secretOf(h), A2, 0, 0, "accept", true), {
    ...openInfo("direct", 65536, "x"),
    checkNumber: number,
  });
  await settle();
  h.controller.confirm(linkId, true, "111 111");
  give("222 222");
  await settle();
  h.controller.confirm(linkId, true, "111 111");
  h.controller.confirm(linkId, false, "111 111");
  await settle();
  assert.equal(h.recipient()?.status, "checking", "an answer about the old number is ignored");
  assert.equal(
    h.actions().some((a) => a.type === "checked"),
    false,
  );
  assert.equal(
    h.actions().some((a) => a.type === "check-differs"),
    false,
  );
  h.controller.confirm(linkId, true, "222 222");
  await dispatched(h, "accepted");
  assert.equal(h.actions().filter((a) => a.type === "checked").length, 1);
});

test("the recipient saying the numbers differ ends the attempt as check-differs", async (t) => {
  const h = start(t, { capabilities: ["check"], payload });
  h.open();
  const linkId = checked(h);
  const peer = await h.join(linkId, A1);
  peer.onOpen?.(
    acceptingChannel(secretOf(h), A1, 0, 0, "accept", false),
    openInfo("direct", 65536, "1"),
  );
  await dispatched(h, "check-differs");
  assert.deepEqual(h.actions().at(-1), { type: "check-differs", linkId });
  assert.equal(h.recipient()?.status, "waiting");
  assert.equal(h.recipient()?.error, CHECK_DIFFERS);
  assert.equal(peer.closed, true);
});

test("the channel closing after the sender said the numbers differ is check-differs, not a drop", async (t) => {
  const h = start(t, { capabilities: ["check"], payload });
  h.open();
  const linkId = checked(h);
  const peer = await h.join(linkId, A1);
  peer.onOpen?.(silentChannel(), openInfo("direct", 65536, "1"));
  await settle();
  h.controller.confirm(linkId, false, "1");
  await settle();
  peer.onClose?.("channel-closed");
  await settle();
  const types = h.actions().map((a) => a.type);
  assert.ok(types.includes("check-differs"));
  assert.equal(types.includes("dropped"), false);
  assert.equal(h.recipient()?.error, CHECK_DIFFERS);
});

test("a safety number not confirmed within CHECK_TIMEOUT_MS times out as CHECK_EXPIRED", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = start(t, { capabilities: ["check"], payload });
  h.open();
  const linkId = checked(h);
  const peer = await h.join(linkId, A1);
  peer.onOpen?.(silentChannel(), openInfo("direct", 65536, "1"));
  await settle();
  t.mock.timers.tick(CHECK_TIMEOUT_MS - 1);
  assert.equal(h.recipient()?.status, "checking");
  t.mock.timers.tick(1);
  assert.deepEqual(h.actions().at(-1), { type: "timeout", linkId });
  assert.equal(h.recipient()?.error, CHECK_EXPIRED);
  assert.equal(
    h.events().some((e) => e.type === "timeout"),
    false,
    "the check deadline emits no timeout event",
  );
});

test("a text with the check on is not refused at channel open, only once both confirmed", async (t) => {
  const h = start(t, {
    capabilities: ["check"],
    payload: () => ({ ...payload(), minChunkBytes: MAX_TEXT_BYTES }),
  });
  h.open();
  const linkId = checked(h);
  const peer = await h.join(linkId, A1);
  peer.onOpen?.(
    acceptingChannel(secretOf(h), A1, 0, 0, "accept", true),
    openInfo("direct", 16384, "1"),
  );
  await settle();
  assert.equal(h.recipient()?.status, "checking");
  assert.equal(
    h.actions().some((a) => a.type === "unsendable"),
    false,
  );
  h.controller.confirm(linkId, true, "1");
  await dispatched(h, "unsendable");
  assert.deepEqual(
    h
      .actions()
      .map((a) => a.type)
      .filter((type) => ["checked", "unsendable"].includes(type)),
    ["checked", "unsendable"],
  );
});

// Request forms (decision 0107).

const FIELDS: Field[] = [{ kind: "file", label: "Your CV" }];

/** Adds a request link, as the submit page does, and returns its ID. */
async function requested(h: Harness): Promise<string> {
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const linkId = h.controller.add("", { request: await joinRequest(parsed) });
  assert.ok(linkId);
  return linkId;
}

test("a request link waits for the requester's form and sends what onForm answers, never payload()", async (t) => {
  const forms: { linkId: string; fields: Field[] }[] = [];
  let read = 0;
  const h = start(t, {
    payload: () => {
      read++;
      return payload();
    },
    onForm: async (linkId, fields) => {
      forms.push({ linkId, fields });
      return payload();
    },
  });
  h.open();
  const linkId = await requested(h);
  const peer = await h.join(linkId, A1);
  peer.onOpen?.(
    acceptingChannel(secretOf(h), A1, 0, 0, "accept", undefined, encodeFields(FIELDS)),
    openInfo(),
  );
  await dispatched(h, "accepted");
  assert.deepEqual(forms, [{ linkId, fields: FIELDS }]);
  assert.equal(read, 0);
});

test("a group's form reaches onForm as a group, and a one-to-one form as not", async (t) => {
  const groups: boolean[] = [];
  // One controller per form, so each pairing's FORM is the first its link gets.
  for (const group of [true, false]) {
    const h = start(t, {
      onForm: async (_linkId, _fields, _signal, isGroup) => {
        groups.push(isGroup);
        return payload();
      },
    });
    h.open();
    const linkId = await requested(h);
    const peer = await h.join(linkId, A1);
    const fields = [{ kind: "text", label: "Lunch" }] as const;
    peer.onOpen?.(
      acceptingChannel(secretOf(h), A1, 0, 0, "accept", undefined, encodeFields(fields, group)),
      openInfo(),
    );
    await dispatched(h, "accepted");
  }
  assert.deepEqual(groups, [true, false]);
});

test('onForm gets the name in each attempt\'s own FORM, "" without one', async (t) => {
  const names: string[] = [];
  const h = start(t, {
    onForm: async (_linkId, _fields, _signal, _group, from) => {
      names.push(from);
      if (names.length === 1) {
        throw new Error("the first attempt drops");
      }
      return payload();
    },
  });
  h.open();
  const linkId = await requested(h);
  for (const [attempt, name, end] of [
    [A1, "Kim", "dropped"],
    [A2, "", "accepted"],
  ] as const) {
    const peer = await h.join(linkId, attempt);
    const form = encodeFields(FIELDS, false, false, name);
    peer.onOpen?.(
      acceptingChannel(secretOf(h), attempt, 0, 0, "accept", undefined, form),
      openInfo(),
    );
    await dispatched(h, end);
  }
  assert.deepEqual(names, ["Kim", ""]);
});

/** A request's connection with `number`: its FORM came encrypted with `secret`, the link's unless given. */
async function formed(
  h: Harness,
  linkId: string,
  attempt: string,
  number: string,
  { secret = secretOf(h), asks = false } = {},
) {
  const peer = await h.join(linkId, attempt);
  peer.onOffer?.();
  const form = encodeFields(FIELDS, false, asks);
  const channel = acceptingChannel(secret, attempt, 0, 0, "accept", undefined, form);
  const send = channel.send.bind(channel) as (data: ArrayBufferView<ArrayBuffer>) => void;
  const frames: number[] = [];
  channel.send = (data: unknown) => {
    frames.push((data as ArrayBufferView).byteLength);
    send(data as ArrayBufferView<ArrayBuffer>);
  };
  peer.onOpen?.(channel, { ...openInfo(), checkNumber: Promise.resolve(number) });
  return { peer, frames };
}

async function deadline(done: () => boolean, what: string): Promise<void> {
  for (const end = performance.now() + 5000; performance.now() < end && !done(); ) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  assert.ok(done(), `timed out waiting for ${what}`);
}

const sent = (frames: number[], count: number) =>
  deadline(() => frames.length >= count, `${count} frames`);

/** Waits until the controller reported `number`. */
async function reported(h: Harness, number: string): Promise<void> {
  const has = () => h.events().some((e) => e.type === "check-number" && e.number === number);
  const until = performance.now() + 5000;
  while (!has() && performance.now() < until) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(has(), `${number} was reported`);
}

const comparing: SenderControllerOptions["onForm"] = async (...args) => {
  await args[5].matched();
  return payload();
};

test("a request's safety number is reported once its FORM came, which says whether it asks to show it", async (t) => {
  for (const asks of [true, false]) {
    const asked: boolean[] = [];
    const h = start(t, {
      onForm: async (...args) => {
        asked.push(args[5].asked);
        return payload();
      },
    });
    h.open();
    const linkId = await requested(h);
    await formed(h, linkId, A1, "123 456", { asks });
    await dispatched(h, "accepted");
    assert.deepEqual(
      h.events().filter((e) => e.type === "check-number"),
      [{ type: "check-number", linkId, number: "123 456" }],
    );
    assert.deepEqual(asked, [asks]);
  }
});

test("a sender who compares sends nothing after INIT until they say that this number matches", async (t) => {
  const shown: string[] = [];
  const h = start(t, {
    onForm: async (...args) => {
      await args[5].matched((number) => shown.push(number));
      return payload();
    },
  });
  h.open();
  const linkId = await requested(h);
  const { frames } = await formed(h, linkId, A1, "123 456");
  await reported(h, "123 456");
  await settle();
  assert.deepEqual(shown, ["123 456"]);
  h.controller.confirm(linkId, false, "123 456");
  h.controller.confirm(linkId, true, "654 321");
  await settle();
  assert.equal(frames.length, 1, "only INIT went out");
  assert.equal(h.recipient()?.status, "offered", "It differs leaves the connection open");

  h.controller.confirm(linkId, true, "123 456");
  await dispatched(h, "accepted");
});

test("a FORM that doesn't decrypt gives no number, and nothing can match", async (t) => {
  let forms = 0;
  const h = start(t, {
    onForm: async (...args) => {
      forms++;
      return comparing(...args);
    },
  });
  h.open();
  const linkId = await requested(h);
  const { frames } = await formed(h, linkId, A1, "123 456", {
    secret: createLink("https://fidant.test").secret,
  });
  await settle(5);
  h.controller.confirm(linkId, true, "123 456");
  await dispatched(h, "dropped");
  assert.equal(forms, 0);
  assert.equal(frames.length, 1, "only INIT went out");
  assert.ok(!h.events().some((e) => e.type === "check-number"));

  // Nor does that answer count on the next connection, which reads its FORM.
  const next = await formed(h, linkId, A2, "123 456");
  await reported(h, "123 456");
  await settle();
  assert.equal(next.frames.length, 1);
});

test("a new connection asks about its own number, and a match holds for the later ones", async (t) => {
  const h = start(t, { onForm: comparing });
  h.open();
  const linkId = await requested(h);
  let { peer } = await formed(h, linkId, A1, "111 111");
  await reported(h, "111 111");
  peer.onClose?.("connection-failed");

  const second = await formed(h, linkId, A2, "222 222");
  peer = second.peer;
  await reported(h, "222 222");
  h.controller.confirm(linkId, true, "111 111");
  await settle();
  assert.equal(second.frames.length, 1, "an answer about the old number doesn't count");
  h.controller.confirm(linkId, true, "222 222");
  await dispatched(h, "accepted");

  // The connections go on after the fifth, but show no number.
  for (let n = 20; n < 26; n++) {
    peer.onClose?.("connection-failed");
    const later = await formed(h, linkId, `${String(n).padStart(21, "A")}A`, `333 3${n}`);
    peer = later.peer;
    await sent(later.frames, 2);
  }
  assert.equal(h.controller.usedUp(linkId), false);
  const told = h.events().filter((e) => e.type === "check-number" || e.type === "number-withheld");
  assert.deepEqual(
    told.map((e) => (e.type === "check-number" ? e.number : null)),
    ["111 111", "222 222", "333 320", "333 321", "333 322", null, null, null],
  );
});

test("a taken answer keeps a request's link going until Remove, with no number after 5 connections", async (t) => {
  const h = start(t, { onForm: async () => payload() });
  h.open();
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const target = await joinRequest(parsed);
  const linkId = h.controller.add("", { request: target }) as string;
  for (let n = 20; n < 27; n++) {
    const { peer, frames } = await formed(
      h,
      linkId,
      `${String(n).padStart(21, "A")}A`,
      `333 3${n}`,
    );
    await sent(frames, 2);
    const accepts = () => h.actions().filter((a) => a.type === "accepted").length;
    await deadline(() => accepts() === n - 19, "the accept");
    peer.onClose?.("connection-failed");
  }
  assert.equal(h.controller.usedUp(linkId), false);
  assert.equal(h.events().filter((e) => e.type === "check-number").length, 5);
  assert.equal(h.events().filter((e) => e.type === "number-withheld").length, 2);

  // The next submission may be compared, and the page can show no number for it.
  h.controller.remove(linkId);
  h.controller.add("", { request: target });
  assert.equal(h.controller.usedUp(linkId), true);
  assert.equal(h.recipient()?.locked, true);
});

test("a match on the fifth connection keeps the link going, also after Remove", async (t) => {
  const matched: string[] = [];
  const h = start(t, {
    onForm: async (...args) => {
      matched.push(await args[5].matched());
      return payload();
    },
  });
  h.open();
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const target = await joinRequest(parsed);
  const linkId = h.controller.add("", { request: target }) as string;
  const open = async (n: number) => {
    const { peer } = await formed(h, linkId, `${String(n).padStart(21, "A")}A`, `333 3${n}`);
    await reported(h, `333 3${n}`);
    return peer;
  };
  for (let n = 20; n < 24; n++) {
    (await open(n)).onClose?.("connection-failed");
  }
  const fifth = await open(24);
  h.controller.confirm(linkId, true, "333 324");
  await dispatched(h, "accepted");
  fifth.onClose?.("connection-failed");
  assert.equal(h.controller.usedUp(linkId), false);
  assert.notEqual(h.recipient()?.locked, true);

  h.controller.remove(linkId);
  h.controller.add("", { request: target });
  await formed(h, linkId, `${"25".padStart(21, "A")}A`, "333 325");
  await deadline(() => matched.length === 2, "the form");
  assert.deepEqual(matched, ["333 324", "333 324"], "the later one asks nothing");
});

test("a sender who never confirms gets 5 connections", async (t) => {
  const h = start(t, { onForm: comparing });
  h.open();
  const linkId = await requested(h);
  for (let n = 20; n < 25; n++) {
    const { peer } = await formed(h, linkId, `${String(n).padStart(21, "A")}A`, `333 3${n}`);
    await reported(h, `333 3${n}`);
    h.controller.confirm(linkId, false, `333 3${n}`);
    peer.onClose?.("connection-failed");
  }
  assert.equal(h.recipient()?.error, CHECK_LIMIT);
  assert.equal(h.recipient()?.locked, true);
});

test("a link hosted again keeps the sender's yes to our relay only when told to", async (t) => {
  const h = start(t, { asks: true });
  h.open();
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const target = await joinRequest(parsed);
  const linkId = request.linkId;
  for (const relay of [true, false]) {
    h.controller.add("", { request: target, relay });
    assert.deepEqual(h.sent.at(-1), {
      t: "host",
      links: [linkId],
      turn: false,
      ...(relay && { turnLinks: [linkId] }),
    });
    const attempt = relay ? A1 : A2;
    const peer = await h.join(linkId, attempt);
    assert.equal(h.peers.at(-1)?.relayAllowed, relay);
    if (!relay) {
      h.receive({ t: "turn-up", link: linkId, attempt });
      peer.onSetupStalled?.();
    }
    assert.equal(h.recipient()?.ask, relay ? undefined : A2);
    h.controller.remove(linkId);
  }
});

test("a requester whose link has closed makes the sender let go of it, and a send link has no such end", async (t) => {
  const h = start(t, { onForm: async () => payload() });
  h.open();
  const linkId = await requested(h);
  const peer = await h.join(linkId, A1);
  peer.onLinkClosed?.();
  assert.equal(h.recipient()?.status, "failed");
  assert.equal(h.recipient()?.error, LINK_CLOSED);
  assert.equal(peer.closed, true);
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [], turn: false });

  const own = start(t);
  own.open();
  const send = own.controller.add("Anna");
  assert.ok(send);
  assert.equal((await own.join(send, A1)).onLinkClosed, undefined);
});

test("a requester that stops an accepted submission makes the sender let go of the link", async (t) => {
  const h = start(t, { onForm: async () => payload() });
  h.open();
  const linkId = await requested(h);
  const peer = await h.join(linkId, A1);
  const form = encodeFields(FIELDS, true);
  peer.onOpen?.(acceptingChannel(secretOf(h), A1, 0, 0, "stop", undefined, form), openInfo());
  await dispatched(h, "declined");
  assert.equal(h.recipient()?.status, "failed");
  assert.equal(h.recipient()?.error, TOO_SLOW);
  assert.equal(peer.closed, true);
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [], turn: false });

  h.receive({ t: "joined", link: linkId, attempt: A2, iceServers: SERVERS, turn: false });
  assert.deepEqual(h.sent.at(-1), { t: "refuse", link: linkId, attempt: A2, reason: "used" });
  assert.equal(h.peers.length, 1);
});

test("someone who leaves after each offer gets 5 connections from a request's sender, also after Remove", async (t) => {
  const h = start(t, { onForm: async () => payload() });
  h.open();
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const target = await joinRequest(parsed);
  const linkId = h.controller.add("", { request: target }) as string;
  // Each attempt ID is 16 bytes in base64url.
  const attack = async (n: number, offered = true) => {
    const peer = await h.join(linkId, `${String(n).padStart(21, "A")}A`);
    if (offered) {
      peer.onOffer?.();
    }
    h.receive({ t: "left", link: linkId });
  };
  // The other end learns no number before the offer, so these don't count.
  for (let n = 10; n < 16; n++) {
    await attack(n, false);
  }
  for (let n = 20; n < 24; n++) {
    await attack(n);
  }
  assert.equal(h.recipient()?.status, "waiting");
  await attack(24);
  assert.equal(h.recipient()?.error, CHECK_LIMIT);
  assert.equal(h.recipient()?.locked, true);
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [], turn: false });

  const before = h.sent.length;
  h.controller.remove(linkId);
  h.controller.add("", { request: target });
  assert.equal(h.recipient()?.error, CHECK_LIMIT, "only a new page or run starts over");
  assert.equal(h.recipient()?.locked, true);
  const hosted = h.sent.slice(before).flatMap((m) => (m.t === "host" ? m.links : []));
  assert.ok(!hosted.includes(linkId), "the used-up link is never hosted again");
});

for (const answer of ["accept", "decline"] as const) {
  test(`a request's fifth connection can still end as ${answer}`, async (t) => {
    const h = start(t, { onForm: async () => payload() });
    h.open();
    const linkId = await requested(h);
    for (let n = 20; n < 25; n++) {
      const attempt = `${String(n).padStart(21, "A")}A`;
      const peer = await h.join(linkId, attempt);
      peer.onOffer?.();
      if (n < 24) {
        h.receive({ t: "left", link: linkId });
        continue;
      }
      const form = encodeFields(FIELDS);
      const channel = acceptingChannel(secretOf(h), attempt, 0, 0, answer, undefined, form);
      peer.onOpen?.(channel, openInfo());
    }
    if (answer === "accept") {
      await dispatched(h, "accepted");
      assert.equal(h.recipient()?.status, "receiving");
      return;
    }
    await dispatched(h, "declined");
    assert.equal(h.recipient()?.status, "declined");
    assert.equal(h.recipient()?.locked, true);
    assert.deepEqual(h.sent.at(-1), { t: "host", links: [], turn: false });
  });
}

test("a plain link is sent payload() even with onForm", async (t) => {
  let asked = 0;
  const h = start(t, {
    payload,
    onForm: async () => {
      asked++;
      return payload();
    },
  });
  h.open();
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  peer.onOpen?.(acceptingChannel(secretOf(h), A1), openInfo());
  await dispatched(h, "accepted");
  assert.equal(asked, 0);
});

test("a request link without onForm is sent payload() and expects no form", async (t) => {
  const h = start(t, { payload });
  h.open();
  const linkId = await requested(h);
  const peer = await h.join(linkId, A1);
  peer.onOpen?.(acceptingChannel(secretOf(h), A1), openInfo());
  await dispatched(h, "accepted");
});

test("a form with a field kind this release doesn't know fails the link as SENDER_OUTDATED", async (t) => {
  const h = start(t, { onForm: async () => payload() });
  h.open();
  const linkId = await requested(h);
  const peer = await h.join(linkId, A1);
  const body = padJson(
    { group: false, fields: [["date", "Pick a day", "2026-12-08"]] },
    FORM_PADDED_BYTES,
  );
  assert.ok(body);
  peer.onOpen?.(acceptingChannel(secretOf(h), A1, 0, 0, "accept", undefined, body), openInfo());
  await dispatched(h, "outdated");
  assert.deepEqual(h.actions().at(-1), { type: "outdated", linkId, older: "sender" });
  assert.equal(h.recipient()?.status, "failed");
  assert.equal(h.recipient()?.error, SENDER_OUTDATED);
  assert.equal(peer.closed, true);
});

test("a text answer to a form on a connection too small for it is unsendable", async (t) => {
  const h = start(t, {
    onForm: async () => ({ ...payload(), minChunkBytes: MAX_TEXT_BYTES }),
  });
  h.open();
  const linkId = await requested(h);
  const peer = await h.join(linkId, A1);
  const form = encodeFields([{ kind: "text", label: "Your password" }]);
  peer.onOpen?.(
    acceptingChannel(secretOf(h), A1, 0, 0, "accept", undefined, form),
    openInfo("direct", 16384),
  );
  await dispatched(h, "unsendable");
  assert.equal(h.recipient()?.error, TOO_SMALL_FOR_TEXT);
});

// Emailed links.

const EMAIL = { to: "ada@example.test", from: "Bo", lang: "en" as const };

const emailed = (h: Harness) => {
  const linkId = h.controller.add("Ada", { email: EMAIL });
  assert.ok(linkId);
  return linkId;
};

test("the server's hello is reported with the email capability, and ignored without it", (t) => {
  const h = start(t, { capabilities: ["email"] });
  h.receive({ t: "hello", mail: true });
  assert.deepEqual(
    h.events().filter((e) => e.type === "hello"),
    [{ type: "hello", mail: true }],
  );
  const plain = start(t);
  plain.receive({ t: "hello", mail: true });
  assert.equal(
    plain.events().some((e) => e.type === "hello"),
    false,
  );
});

test("an emailed link needs the email capability", (t) => {
  const h = start(t);
  assert.throws(() => h.controller.add("Ada", { email: EMAIL }));
  assert.equal(h.controller.state().recipients.length, 0);
  assert.equal(
    h.sent.some((m) => m.t === "email"),
    false,
  );
});

test("an emailed link's email goes out after the host that names its link", (t) => {
  const h = start(t, { capabilities: ["email"] });
  h.open();
  const linkId = emailed(h);
  const secret = secretOf(h);
  assert.deepEqual(
    h.sent.map((m) => m.t),
    ["host", "host", "email"],
  );
  const hosted = h.sent[1];
  assert.ok(hosted?.t === "host" && hosted.links.includes(linkId));
  assert.deepEqual(h.sent[2], {
    t: "email",
    link: linkId,
    to: EMAIL.to,
    secret,
    from: EMAIL.from,
    lang: "en",
  });
  assert.equal(h.recipient()?.email, EMAIL.to);
  assert.equal(h.recipient()?.mail, "sending");
  assert.equal(
    h
      .events()
      .some((e) => JSON.stringify(e).includes(secret) || JSON.stringify(e).includes(EMAIL.to)),
    false,
    "no event carries the secret or the address",
  );
});

test("an email that can't be sent marks the mail failed and keeps the plain link", (t) => {
  const h = start(t, { capabilities: ["email"] });
  h.open();
  h.drop();
  const linkId = emailed(h);
  assert.deepEqual(h.actions().at(-1), { type: "email", linkId, status: "failed" });
  assert.equal(h.recipient()?.linkId, linkId);
  assert.equal(h.recipient()?.mail, "failed");
  assert.equal(h.recipient()?.mark, undefined);
});

test("the server's reply with a mark gives the recipient the emailed link", (t) => {
  const h = start(t, { capabilities: ["email"] });
  h.open();
  const linkId = emailed(h);
  const secret = secretOf(h);
  h.receive({ t: "email", link: linkId, status: "sent", mark: "MARK" });
  assert.equal(h.recipient()?.mail, "sent");
  assert.equal(h.recipient()?.mark, "MARK");
  assert.equal(
    h.recipient()?.url,
    `https://fidant.test/r/${linkId}#${emailedFragment("MARK", secret)}`,
  );
});

test("a refusal without a mark swaps in a fresh link and hosts its ID", (t) => {
  const h = start(t, { capabilities: ["email"] });
  h.open();
  const linkId = emailed(h);
  h.receive({ t: "email", link: linkId, status: "limit" });
  const fresh = h.recipient();
  assert.ok(fresh);
  assert.notEqual(fresh.linkId, linkId);
  assert.equal(fresh.mail, "limit");
  const last = h.sent.at(-1);
  assert.ok(last?.t === "host");
  assert.deepEqual(last.links, [fresh.linkId]);
});

// Reset and the relay toggle.

/** A link whose attempt stalled with the relay refused, so it asks the sender. */
async function asking(h: Harness): Promise<string> {
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  h.receive({ t: "turn-up", link: linkId, attempt: A1 });
  peer.onSetupStalled?.();
  assert.equal(h.recipient()?.ask, A1);
  return linkId;
}

test("a reset needs the reset capability", (t) => {
  const h = start(t);
  h.open();
  added(h);
  assert.throws(() => h.controller.reset());
  assert.equal(h.controller.state().recipients.length, 1);
});

test("a reset closes the active connections and hosts no link", async (t) => {
  const h = start(t, { capabilities: ["reset"] });
  h.open();
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  added(h);
  const before = h.sent.length;
  h.controller.reset();
  assert.equal(peer.closed, true);
  assert.deepEqual(h.controller.state().recipients, []);
  assert.deepEqual(h.sent.slice(before), [{ t: "host", links: [], turn: false }]);
});

test("a reset of an empty list sends nothing", (t) => {
  const h = start(t, { capabilities: ["reset"] });
  h.open();
  const before = h.sent.length;
  h.controller.reset();
  assert.deepEqual(h.sent.slice(before), []);
  assert.equal(
    h.actions().some((a) => a.type === "reset"),
    true,
  );
});

test("a reset goes back to the relay the controller was made with", (t) => {
  const h = start(t, { capabilities: ["reset"] });
  h.open();
  h.controller.setRelay(true);
  const allowed = added(h);
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [allowed], turn: true });
  h.controller.reset();
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [], turn: false });
  const linkId = added(h);
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [linkId], turn: false });
});

test("a lost file closes an unsent link's connection and hosts without it", async (t) => {
  const h = start(t);
  h.open();
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  const before = h.sent.length;
  h.controller.fileLost();
  assert.equal(peer.closed, true);
  assert.equal(h.controller.state().recipients[0]?.locked, true);
  assert.deepEqual(h.sent.slice(before), [{ t: "host", links: [], turn: false }]);
});

test("a reset can keep the relay allowed, hosting once with it", (t) => {
  const h = start(t, { capabilities: ["reset"] });
  h.open();
  h.controller.setRelay(true);
  added(h);
  const before = h.sent.length;
  h.controller.reset("allowed");
  assert.deepEqual(h.sent.slice(before), [{ t: "host", links: [], turn: true }]);
  const linkId = added(h);
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [linkId], turn: true });
});

test("allowing the relay hosts once with the grants and turn on, then refuses each open ask", async (t) => {
  const h = start(t, { asks: true });
  h.open();
  const first = await asking(h);
  const second = await asking(h);
  const before = h.sent.length;
  h.controller.setRelay(true);
  assert.deepEqual(h.sent.slice(before), [
    { t: "host", links: [first, second], turn: true, turnLinks: [first, second] },
    { t: "refuse", link: first, attempt: A1, reason: "turn" },
    { t: "refuse", link: second, attempt: A1, reason: "turn" },
  ]);
  assert.equal(
    h.controller.state().recipients.some((r) => r.ask !== undefined),
    false,
  );
});

test("allowing the relay with no ask hosts with turn on, and refusing it hosts with turn off", (t) => {
  const h = start(t);
  h.open();
  const linkId = added(h);
  const before = h.sent.length;
  h.controller.setRelay(true);
  h.controller.setRelay(false);
  assert.deepEqual(h.sent.slice(before), [
    { t: "host", links: [linkId], turn: true },
    { t: "host", links: [linkId], turn: false },
  ]);
});

// Teardown.

test("closeConnections closes every peer and cancels pending refusals, but keeps signaling", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = start(t, { capabilities: ["outdated-refusal"], setupTimeoutMs: 50 });
  h.open();
  const first = added(h);
  const outdated = await h.join(first, A1);
  outdated.onClose?.("peer-outdated");
  const second = added(h);
  const peer = await h.join(second, A1);
  h.controller.closeConnections();
  assert.equal(peer.closed, true);
  assert.equal(h.closes(), 0);
  const before = h.sent.length;
  t.mock.timers.tick(50);
  assert.deepEqual(h.sent.slice(before), [], "the outdated attempt's refusal is cancelled");
});

// The refusal of an outdated attempt's joiner.

for (const reason of ["outdated", "peer-outdated"] as const) {
  test(`with outdated-refusal, a ${reason} attempt's joiner is refused at its join deadline while hosted`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const h = start(t, { capabilities: ["outdated-refusal"], setupTimeoutMs: 50 });
    h.open();
    const linkId = added(h);
    const peer = await h.join(linkId, A1);
    const before = h.sent.length;
    peer.onClose?.(reason);
    assert.deepEqual(h.sent.slice(before), [], "the reducer refuses nothing");
    t.mock.timers.tick(50);
    assert.deepEqual(h.sent.slice(before), [
      { t: "refuse", link: linkId, attempt: A1, reason: "drop" },
    ]);
  });
}

for (const [after, end] of [
  ["the link is removed", (h: Harness, linkId: string) => h.controller.remove(linkId)],
  ["close()", (h: Harness) => void h.controller.close()],
] as const) {
  test(`with outdated-refusal, nothing is refused after ${after}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const h = start(t, { capabilities: ["outdated-refusal"], setupTimeoutMs: 50 });
    h.open();
    const linkId = added(h);
    const peer = await h.join(linkId, A1);
    peer.onClose?.("peer-outdated");
    end(h, linkId);
    const before = h.sent.length;
    t.mock.timers.tick(50);
    assert.deepEqual(h.sent.slice(before), []);
  });
}

test("without outdated-refusal, an outdated attempt's joiner is never refused", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = start(t, { setupTimeoutMs: 50 });
  h.open();
  const linkId = added(h);
  const peer = await h.join(linkId, A1);
  const before = h.sent.length;
  peer.onClose?.("peer-outdated");
  t.mock.timers.tick(50);
  assert.deepEqual(h.sent.slice(before), []);
});
