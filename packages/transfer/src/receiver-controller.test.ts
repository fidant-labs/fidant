import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientMessage, ServerMessage } from "@fidant/protocol";
import { BUNDLE_NAME, BUNDLE_TYPE, BundleSink, bundleOf, maxGroupBundleBytes } from "./bundle.ts";
import { createLink } from "./link.ts";
import type { Peer } from "./peer.ts";
import { GROUP_OFFER_MS, type Sink } from "./receive-file.ts";
import {
  createReceiverController,
  type ReceiverAttempt,
  type ReceiverController,
  type ReceiverControllerOptions,
  type ReceiverEnd,
  type ReceiverEvent,
  type ReceiverRequest,
} from "./receiver-controller.ts";
import { createRequest, joinRequest, parseRequestLink } from "./request.ts";
import { type SendResult, sendFile } from "./send-file.ts";
import { channelPair, type FakePeer, fakes, openInfo, silentChannel } from "./sender-fakes.ts";
import { TEXT_NAME, TEXT_TYPE } from "./text-secret.ts";

const SERVERS = [
  { urls: ["stun:turn.example:3478"] },
  { urls: ["turn:turn.example:3478?transport=udp"], username: "u", credential: "c" },
];

/** One signaling socket per attempt, each a fake server of its own. */
type Socket = ReturnType<typeof fakes>;

type Harness = {
  controller: ReceiverController;
  sockets: Socket[];
  /** Each peer's options, as the controller made it, and the peer it got. */
  peers: { options: FakePeer; peer: Peer & { answered: boolean } }[];
  events: ReceiverEvent[];
  ends: ReceiverEnd[];
  opened: ReceiverAttempt[];
  grants: number;
  /** The socket of the latest attempt. */
  socket(): Socket;
  /** Every `join` sent, on every socket, in order. */
  joins(): Extract<ClientMessage, { t: "join" }>[];
  /** Hands the latest socket a message from the server. */
  receive(message: ServerMessage): void;
};

function harness(
  t: { after: (fn: () => unknown) => void },
  target: { link: NonNullable<ReceiverControllerOptions["link"]> } | { request: ReceiverRequest },
  overrides: Partial<Omit<ReceiverControllerOptions, "link" | "request">> = {},
): Harness {
  const sockets: Socket[] = [];
  const peers: Harness["peers"] = [];
  const events: ReceiverEvent[] = [];
  const ends: ReceiverEnd[] = [];
  const opened: ReceiverAttempt[] = [];
  const h: Harness = {
    controller: undefined as unknown as ReceiverController,
    sockets,
    peers,
    events,
    ends,
    opened,
    grants: 0,
    socket: () => sockets.at(-1) as Socket,
    joins: () =>
      sockets.flatMap((s) => s.sent.filter((m) => m.t === "join")) as Extract<
        ClientMessage,
        { t: "join" }
      >[],
    receive: (message) => h.socket().receive(message),
  };
  h.controller = createReceiverController({
    ...target,
    signalingUrl: "wss://fidant.test/signal",
    connect: () => {
      const socket = fakes();
      sockets.push(socket);
      return socket.seams.connect({ url: "wss://fidant.test/signal" });
    },
    createPeer: (options) => {
      const socket = h.socket();
      // The fake peer builds its connection through `rtc`, which the page never passes.
      const peer = socket.seams.createPeer({ ...options, rtc: socket.seams.rtc });
      peers.push({
        options: socket.peers.at(-1) as FakePeer,
        peer: peer as Harness["peers"][0]["peer"],
      });
      return peer;
    },
    certificate: async () => ({}) as RTCCertificate,
    session: {
      granted: () => h.grants > 0,
      keepGrant: () => {
        h.grants++;
      },
      token: () => undefined,
      keepToken: () => {},
    },
    onEvent: (event) => events.push(event),
    receive: (attempt) => {
      opened.push(attempt);
      return { offer: () => new Promise(() => {}), onResume: () => {}, onProgress: () => {} };
    },
    onEnd: (end) => ends.push(end),
    ...overrides,
  });
  t.after(() => {
    h.controller.closeNow(false);
    h.controller.close();
  });
  return h;
}

/** Lets pending promise callbacks and WebCrypto's key derivation run. */
async function settle(turns = 20): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/**
 * Waits for async work (the certificate, WebCrypto derivation) a test asserts on; slow under load,
 * so bounded by wall time. Tests under `t.mock.timers` fake only setTimeout, so Date.now and
 * setImmediate stay real here.
 */
async function until(done: () => boolean, what: string): Promise<void> {
  for (const end = Date.now() + 5000; Date.now() < end && !done(); ) {
    await settle(1);
  }
  assert.ok(done(), `timed out waiting for ${what}`);
}

/**
 * Starts an attempt's socket and waits for its first `join` (or `gate`), which follows the
 * certificate and, for a link, the signal key's derivation. Every new attempt's socket is made
 * synchronously, so the latest socket is already the one to open.
 */
async function openSocket(h: Harness): Promise<void> {
  const socket = h.socket();
  socket.open();
  await until(() => socket.sent.length > 0, "the first join");
}

/** A one-to-one request's side of ReceiverRequest: one text field. */
const oneToOne = (request: { linkId: string; keys: CryptoKeyPair }) => ({
  linkId: request.linkId,
  keys: request.keys,
  fields: [{ kind: "text" as const, label: "Note" }],
  from: "",
  onSenderKey: (_key: string | undefined) => {},
});

/** An open data channel whose readyState stays "connecting", as Chromium can leave it (decision 0141). */
function stuckChannel(): RTCDataChannel {
  return Object.assign(silentChannel(), { readyState: "connecting" });
}

const lastJoin = (h: Harness) => {
  const join = h.joins().at(-1);
  assert.ok(join, "a join went out");
  return join;
};

/** Answers the latest join with `joined`, as the server does when it pairs. */
function pair(h: Harness, turn = false): void {
  const { link, attempt } = lastJoin(h);
  h.receive({ t: "joined", link, attempt, iceServers: SERVERS, turn });
}

/**
 * Opens the latest peer's channel and sends from the sender's end of a channelPair with the real
 * sendFile, on the latest join's attempt and `secret`: a bundle of `size` bytes whose bytes are
 * never read, so only an offer the recipient takes would need them. With `request`, as a request's
 * sender, which answers the requester's FORM. Resolves with what sendFile resolves with. The pair
 * delivers on setTimeout, so a test under `t.mock.timers` ticks it along. With `check`, the
 * connection has the safety number on, and the sender says it matches.
 */
function sendBundle(
  h: Harness,
  {
    secret,
    size,
    request,
    check,
  }: { secret: string; size: number; request: boolean; check?: string },
): Promise<SendResult> {
  const { sender, recipient } = channelPair();
  const payload = {
    file: {
      name: BUNDLE_NAME,
      type: BUNDLE_TYPE,
      size,
      slice: () => ({ arrayBuffer: () => Promise.reject(new Error("the offer was taken")) }),
    },
    from: "",
    sha256: Promise.resolve(new Uint8Array(32)),
  };
  const { attempt } = lastJoin(h);
  const result = sendFile({
    channel: sender as unknown as RTCDataChannel,
    maxMessageSize: 65536,
    secret,
    attempt,
    signal: new AbortController().signal,
    onAccepted: () => {},
    onProgress: () => {},
    ...(check !== undefined && { confirm: Promise.resolve(true) }),
    ...(request ? { form: async () => payload } : payload),
  });
  h.peers
    .at(-1)
    ?.options.onOpen(recipient as unknown as RTCDataChannel, openInfo("direct", 65536, check));
  return result;
}

/** A receive hook that records each offer and leaves it unanswered. */
function offers(list: { size: number }[]): ReceiverControllerOptions["receive"] {
  return () => ({
    offer: (offer) => {
      list.push(offer);
      return new Promise(() => {});
    },
    onResume: () => {},
    onProgress: () => {},
  });
}

async function sendLink(t: Parameters<typeof harness>[0], overrides = {}) {
  const link = createLink("https://fidant.test");
  const h = harness(t, { link: { linkId: link.linkId, secret: link.secret } }, overrides);
  h.controller.start();
  await openSocket(h);
  return { h, linkId: link.linkId };
}

test("each attempt joins with a fresh attempt ID, and a dropped socket starts at most 4 more", async (t) => {
  const { h } = await sendLink(t);
  for (let drop = 1; drop <= 4; drop++) {
    h.socket().drop();
    await openSocket(h);
    assert.equal(h.sockets.length, drop + 1, "a new socket per attempt");
  }
  const ids = h.joins().map((j) => j.attempt);
  assert.equal(ids.length, 5);
  assert.equal(new Set(ids).size, 5, "each join carries its own attempt ID");
  // The fifth drop is one too many.
  h.socket().drop();
  await settle();
  assert.equal(h.sockets.length, 5);
  assert.deepEqual(h.ends, [{ type: "error", problem: "server" }]);
});

test("no new attempt follows a dropped socket once the peer answered the offer", async (t) => {
  const { h } = await sendLink(t);
  pair(h);
  const made = h.peers[0];
  assert.ok(made, "a peer at `joined`");
  made.peer.answered = true;
  h.socket().drop();
  await settle();
  assert.equal(h.sockets.length, 1, "no new socket");
  assert.equal(h.joins().length, 1);
  assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);
});

test("a late message of an older attempt changes nothing", async (t) => {
  const { h } = await sendLink(t);
  const old = h.socket();
  const { link, attempt } = lastJoin(h);
  h.socket().drop();
  await openSocket(h);
  const before = h.events.length;
  old.receive({ t: "joined", link, attempt, iceServers: SERVERS, turn: true });
  old.receive({ t: "refused", reason: "turn" });
  old.receive({ t: "refused", reason: "unknown" });
  old.receive({ t: "host-gone" });
  old.receive({ t: "error", code: "bad-message" });
  await settle();
  assert.equal(h.peers.length, 0, "no peer for the old attempt");
  assert.equal(h.sockets.length, 2, "no new attempt");
  assert.equal(h.grants, 0);
  assert.deepEqual(h.ends, []);
  assert.deepEqual(h.events.slice(before), []);
  // The current attempt still pairs.
  pair(h);
  assert.equal(h.peers.length, 1);
});

test("`starting` sends the same join again after 1 s, and `busy` ends a link's attempt", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { h } = await sendLink(t);
  h.receive({ t: "refused", reason: "starting" });
  t.mock.timers.tick(999);
  assert.equal(h.joins().length, 1);
  t.mock.timers.tick(1);
  assert.equal(h.joins().length, 2);
  assert.deepEqual(h.joins()[1], h.joins()[0], "the same join, on the same socket");
  assert.equal(h.sockets.length, 1);
  h.receive({ t: "refused", reason: "busy" });
  assert.deepEqual(h.ends, [{ type: "error", problem: "busy" }]);
});

test("a request's parked join asks again 5 s after `busy`", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const request = await createRequest("https://fidant.test");
  const h = harness(t, {
    request: oneToOne(request),
  });
  h.controller.start();
  await openSocket(h);
  assert.equal(lastJoin(h).wait, true);
  assert.deepEqual(h.events, [{ type: "waiting" }, { type: "socket-open" }]);
  h.receive({ t: "refused", reason: "busy" });
  t.mock.timers.tick(4999);
  assert.equal(h.joins().length, 1);
  t.mock.timers.tick(1);
  assert.equal(h.joins().length, 2);
  assert.equal(h.sockets.length, 1);
  assert.deepEqual(h.ends, []);
});

test("the connect timeout ends an attempt 30 s after its join: no `joined` is the server's fault", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { h } = await sendLink(t);
  t.mock.timers.tick(29_999);
  assert.deepEqual(h.ends, []);
  t.mock.timers.tick(1);
  assert.deepEqual(h.ends, [{ type: "error", problem: "server" }]);
});

test("a request's sender key derives the secret and passes the pin before any peer exists", async (t) => {
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const sender = await joinRequest(parsed);
  const asked: { key: string | undefined; peers: number }[] = [];
  const offered: { size: number }[] = [];
  const h: Harness = harness(
    t,
    {
      request: {
        ...oneToOne(request),
        onSenderKey: (key) => asked.push({ key, peers: h.peers.length }),
      },
    },
    { receive: offers(offered) },
  );
  // Another sender's pin, cleared: unpin lets the next key in and says no key is current.
  h.controller.pin("another sender");
  h.controller.unpin();
  h.controller.start();
  await openSocket(h);
  pair(h);
  assert.equal(h.peers.length, 0, "no peer before the key");
  h.receive({ t: "relay", link: request.linkId, data: sender.jobKey });
  // The sender's first signal comes right behind its key, before the peer exists.
  h.receive({ t: "relay", link: request.linkId, data: "offer" });
  await until(() => h.peers.length > 0, "the peer after the sender key");
  assert.deepEqual(asked, [
    { key: undefined, peers: 0 },
    { key: sender.jobKey, peers: 0 },
  ]);
  assert.equal(h.peers.length, 1);
  // An offer arrives only if both sides derived the same secret: every frame after INIT is
  // encrypted with a key from it.
  void sendBundle(h, { secret: sender.link.secret, size: 100, request: true });
  await until(() => offered.length > 0, "the sender's offer");
  assert.equal(offered[0]?.size, 100);
  assert.deepEqual(h.ends, []);
});

test("a request's sender key the pin refuses, or no key at all, ends the pairing with no peer", async (t) => {
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const sender = await joinRequest(parsed);
  for (const [data, pinned, problem] of [
    [sender.jobKey, true, "taken"],
    ["not a key", false, "bad-key"],
    // The request's own key.
    [parsed.publicKey, false, "bad-key"],
  ] as const) {
    const h = harness(t, {
      request: { ...oneToOne(request), onSenderKey: () => assert.fail("no key taken") },
    });
    if (pinned) {
      h.controller.pin("another sender");
    }
    h.controller.start();
    await openSocket(h);
    pair(h);
    h.receive({ t: "relay", link: request.linkId, data });
    await until(() => h.ends.length > 0, `the end for ${problem}`);
    assert.equal(h.peers.length, 0, problem);
    assert.deepEqual(h.ends, [{ type: "error", problem }]);
    assert.equal(h.socket().closes(), 1, "the socket closes, which ends the pairing");
  }
});

test("a sender key whose attempt ended while it was derived makes no peer", async (t) => {
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const sender = await joinRequest(parsed);
  const h = harness(t, {
    request: { ...oneToOne(request), onSenderKey: () => assert.fail("no key taken") },
  });
  h.controller.start();
  await openSocket(h);
  pair(h);
  h.receive({ t: "relay", link: request.linkId, data: sender.jobKey });
  h.controller.start();
  // ponytail: no observable shows the stale derivation finished, so wait long. A wait that
  // ends too soon can only let this test pass, never fail it.
  await settle(500);
  assert.equal(h.peers.length, 0);
  assert.deepEqual(h.ends, []);
});

test("`refused` with `turn` starts at most 4 attempts with our relay per start()", async (t) => {
  const { h } = await sendLink(t);
  for (let restart = 1; restart <= 4; restart++) {
    pair(h, true);
    h.receive({ t: "refused", reason: "turn" });
    await openSocket(h);
    assert.equal(h.sockets.length, restart + 1);
  }
  assert.ok(h.grants > 0, "the grant is kept");
  pair(h, true);
  assert.equal(h.peers.at(-1)?.options.relayFromStart, true, "the new attempt starts with TURN");
  assert.equal(h.peers[0]?.options.relayFromStart, false, "the first one didn't");
  h.receive({ t: "refused", reason: "turn" });
  await settle();
  assert.equal(h.sockets.length, 5, "the fifth is one too many");
  assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);

  // Try again counts from 0.
  h.controller.start();
  await openSocket(h);
  pair(h, true);
  h.receive({ t: "refused", reason: "turn" });
  await openSocket(h);
  assert.equal(h.sockets.length, 7);
});

test("a stalled setup with our relay up waits for the sender with no timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { h } = await sendLink(t);
  pair(h);
  const { attempt } = lastJoin(h);
  h.receive({ t: "turn-up", link: lastJoin(h).link, attempt });
  h.peers[0]?.options.onSetupStalled?.();
  assert.equal(h.events.at(-1)?.type, "relay-wait");
  h.peers[0]?.options.onClose("connection-failed");
  t.mock.timers.tick(60_000);
  assert.deepEqual(h.ends, [], "a dead peer is kept while the sender is asked");
});

test("a channel stuck on connecting joins again as a new attempt, at most 4 times", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { h } = await sendLink(t);
  for (let rejoin = 1; rejoin <= 4; rejoin++) {
    pair(h);
    const channel = stuckChannel();
    h.peers.at(-1)?.options.onOpen(channel, openInfo());
    const attempt = h.opened.at(-1);
    assert.ok(attempt?.channelOpen);
    channel.dispatchEvent(new MessageEvent("message", { data: new ArrayBuffer(1) }));
    assert.ok(attempt.signal.aborted, "the transfer is aborted");
    assert.equal(h.sockets.length, rejoin, "nothing starts before receiveFile hands back its part");
    await until(() => h.sockets.length > rejoin, "the new attempt after receiveFile's rejection");
    await openSocket(h);
  }
  pair(h);
  const channel = stuckChannel();
  h.peers.at(-1)?.options.onOpen(channel, openInfo());
  channel.dispatchEvent(new MessageEvent("message", { data: new ArrayBuffer(1) }));
  await settle();
  t.mock.timers.tick(1000);
  assert.equal(h.sockets.length, 5);
  assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);
});

test("a peer lost before the file waits 1 s for `host-gone`, which says the sender left", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { h } = await sendLink(t);
  pair(h);
  const channel = silentChannel();
  h.peers[0]?.options.onOpen(channel, openInfo());
  // receiveFile rejects once the channel closes, with nothing kept.
  channel.dispatchEvent(new Event("close"));
  await settle();
  t.mock.timers.tick(999);
  assert.deepEqual(h.ends, []);
  t.mock.timers.tick(1);
  assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);

  h.controller.start();
  await openSocket(h);
  h.receive({ t: "host-gone" });
  assert.deepEqual(h.ends.at(-1), { type: "error", problem: "left" });
});

test("an emailed link asks the gate, sends the code and joins with the token", async (t) => {
  const link = createLink("https://fidant.test");
  const mark = "MMMMMMMMMMMMMMMMMMMMMA";
  const kept: (string | undefined)[] = [];
  const h = harness(
    t,
    { link: { linkId: link.linkId, secret: link.secret, mark } },
    {
      session: {
        granted: () => false,
        keepGrant: () => {},
        token: () => undefined,
        keepToken: (token) => kept.push(token),
      },
    },
  );
  h.controller.start();
  await openSocket(h);
  assert.deepEqual(h.socket().sent, [{ t: "gate", link: link.linkId, mark }]);
  h.receive({ t: "gate", link: link.linkId, to: "a***@example.com" });
  assert.deepEqual(h.events.at(-1), { type: "verify", to: "a***@example.com", asked: false });
  h.controller.sendCode();
  h.controller.code("123456");
  const token = "TTTTTTTTTTTTTTTTTTTTTA";
  h.receive({ t: "token", link: link.linkId, token });
  assert.deepEqual(h.socket().sent.slice(1), [
    { t: "send-code", link: link.linkId, mark },
    { t: "code", link: link.linkId, code: "123456", mark },
    { t: "join", link: link.linkId, attempt: lastJoin(h).attempt, token },
  ]);
  assert.deepEqual(kept, [token]);

  // A gate with no address: the binding is gone.
  h.controller.start();
  await openSocket(h);
  h.receive({ t: "gate", link: link.linkId, to: "" });
  assert.deepEqual(h.ends, [{ type: "error", problem: "unbound" }]);
});

test("a resume token takes the attempt back on the next socket", async (t) => {
  const { h, linkId } = await sendLink(t);
  pair(h);
  h.peers[0]?.options.onOpen(silentChannel(), openInfo());
  const { attempt } = lastJoin(h);
  const token = "RRRRRRRRRRRRRRRRRRRRRA";
  h.receive({ t: "resume", link: linkId, attempt, token });
  h.socket().drop();
  h.socket().open();
  assert.deepEqual(h.socket().sent.at(-1), { t: "resume", link: linkId, attempt, token });
  assert.equal(h.sockets.length, 1, "the same attempt, on its own client's new socket");
  assert.deepEqual(h.ends, []);
});

test("close() lets a peer that lingers after RECEIPT finish; closeNow() closes it at once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const now of [false, true]) {
    const { h } = await sendLink(t);
    pair(h);
    h.peers[0]?.options.onOpen(silentChannel(), openInfo());
    h.opened[0]?.end({ type: "received" }, true);
    assert.deepEqual(h.ends, [{ type: "received" }]);
    const fake = h.socket().peers[0];
    assert.equal(fake?.closed, false, "the peer lingers");
    if (now) {
      h.controller.closeNow(false);
      assert.equal(fake?.closed, true);
    } else {
      h.controller.close();
      assert.equal(fake?.closed, false);
      t.mock.timers.tick(5000);
      assert.equal(fake?.closed, true);
    }
  }
});

test("a group's page holds its socket after a delivery, and one that never paired parks again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const sender = await joinRequest(parsed);
  const calls: string[] = [];
  const h = harness(t, {
    request: {
      linkId: request.linkId,
      keys: request.keys,
      fields: [{ kind: "text", label: "Note" }],
      from: "",
      group: {
        onPaired: () => calls.push("paired"),
        onEnded: () => calls.push("ended"),
        onFailed: () => calls.push("failed"),
      },
    },
  });
  h.controller.start();
  await openSocket(h);
  assert.equal(lastJoin(h).group, true);
  // Unpaired: the server's error parks it again after 5 s, as a fresh start.
  h.receive({ t: "error", code: "not-on-link" });
  assert.deepEqual(h.ends, [], "the card shows no end");
  t.mock.timers.tick(5000);
  await openSocket(h);
  assert.equal(h.sockets.length, 2);

  pair(h);
  h.receive({ t: "relay", link: request.linkId, data: sender.jobKey });
  await until(() => calls.length > 0, "the group's pairing");
  assert.deepEqual(calls, ["paired"]);
  h.peers[0]?.options.onOpen(silentChannel(), openInfo());
  h.opened[0]?.end({ type: "received" }, true);
  assert.deepEqual(calls, ["paired", "ended"]);
  assert.equal(h.socket().closes(), 0, "the socket waits for the sender to let go");
  h.receive({ t: "host-gone" });
  assert.equal(h.socket().closes(), 1);
});

test("a safety number with no confirm ends the attempt before receiveFile runs; with one, confirm gets the number", async (t) => {
  for (const withConfirm of [false, true]) {
    const offers: unknown[] = [];
    const numbers: string[] = [];
    const { h } = await sendLink(t, {
      receive: () => ({
        offer: (offer: unknown) => {
          offers.push(offer);
          return new Promise(() => {});
        },
        onResume: () => {},
        onProgress: () => {},
        ...(withConfirm && {
          confirm: (number: string) => {
            numbers.push(number);
            return new Promise<boolean>(() => {});
          },
        }),
      }),
    });
    pair(h);
    const { sender, recipient } = channelPair();
    const heard: unknown[] = [];
    sender.addEventListener("message", (event) => heard.push(event));
    h.peers[0]?.options.onOpen(
      recipient as unknown as RTCDataChannel,
      openInfo("direct", 65536, "12345"),
    );
    await settle();
    assert.deepEqual(heard, [], "nothing went out on the channel");
    assert.deepEqual(offers, []);
    if (withConfirm) {
      assert.deepEqual(h.ends, []);
      assert.deepEqual(numbers, ["12345"]);
    } else {
      assert.deepEqual(h.ends, [{ type: "error", problem: "check" }]);
    }
  }
});

test("a group's offer over its cap is declined before it is taken, and one under it reaches offer", async (t) => {
  const fields = [{ kind: "text" as const, label: "Note" }];
  const cap = maxGroupBundleBytes(fields);
  for (const size of [cap + 1, cap]) {
    const request = await createRequest("https://fidant.test");
    const parsed = parseRequestLink(request.url);
    assert.ok(parsed);
    const sender = await joinRequest(parsed);
    const calls: string[] = [];
    const offered: { size: number }[] = [];
    const h = harness(
      t,
      {
        request: {
          linkId: request.linkId,
          keys: request.keys,
          fields,
          from: "",
          group: {
            onPaired: () => calls.push("paired"),
            onEnded: () => calls.push("ended"),
            onFailed: () => calls.push("failed"),
          },
        },
      },
      { receive: offers(offered) },
    );
    h.controller.start();
    await openSocket(h);
    pair(h);
    h.receive({ t: "relay", link: request.linkId, data: sender.jobKey });
    await until(() => h.peers.length > 0, "the peer after the sender key");
    const result = sendBundle(h, { secret: sender.link.secret, size, request: true });
    if (size > cap) {
      await until(() => offered.length > 0 || calls.length > 1, "the group's end");
      assert.deepEqual(offered, [], "offer never sees it");
      assert.deepEqual(calls, ["paired", "ended"]);
      assert.deepEqual(await result, { type: "declined" }, "the sender sees DECLINE");
      assert.equal(h.controller.attempt?.ended, true);
    } else {
      await until(() => offered.length > 0, "the offer under the cap");
      assert.equal(offered[0]?.size, cap);
      assert.deepEqual(calls, ["paired"]);
    }
    assert.deepEqual(h.ends, [], "a group's card takes the end, not onEnd");
  }
});

/** A one-to-one request and a sender's key for it. */
async function requestAndSender() {
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  return { request, sender: await joinRequest(parsed) };
}

/**
 * Pairs the latest parked join with `jobKey`, opens its channel, keeps it open `openMs`, then
 * loses it before any offer and waits out the 1 s grace for `host-gone`.
 */
async function loseBeforeOffer(
  t: { mock: { timers: { tick(ms: number): void } } },
  h: Harness,
  { linkId, jobKey, openMs = 0 }: { linkId: string; jobKey: string; openMs?: number },
): Promise<void> {
  await openSocket(h);
  const before = h.peers.length;
  pair(h);
  h.receive({ t: "relay", link: linkId, data: jobKey });
  await until(() => h.peers.length > before, "the peer after the sender key");
  const channel = silentChannel();
  h.peers.at(-1)?.options.onOpen(channel, openInfo());
  t.mock.timers.tick(openMs);
  channel.dispatchEvent(new Event("close"));
  await settle();
  t.mock.timers.tick(1000);
}

test("a one-to-one request's connection lost before the offer waits again, at most 4 times", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { request, sender } = await requestAndSender();
  const h = harness(t, { request: oneToOne(request) });
  h.controller.start();
  const lose = () => loseBeforeOffer(t, h, { linkId: request.linkId, jobKey: sender.jobKey });
  for (let loss = 1; loss <= 4; loss++) {
    await lose();
    assert.deepEqual(h.ends, [], "no end shows");
    assert.equal(h.sockets.length, loss + 1, "a new attempt");
    await openSocket(h);
    assert.equal(lastJoin(h).wait, true, "which parks");
  }
  // The fifth is one too many.
  await lose();
  assert.equal(h.sockets.length, 5);
  assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);
});

test("a one-to-one request's channel open 10 s starts the count of new attempts over", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { request, sender } = await requestAndSender();
  const h = harness(t, { request: oneToOne(request) });
  h.controller.start();
  const lose = (openMs = 0) =>
    loseBeforeOffer(t, h, { linkId: request.linkId, jobKey: sender.jobKey, openMs });
  for (let loss = 1; loss <= 4; loss++) {
    await lose();
  }
  // A fifth loss would end the attempt, but this channel stayed open 10 s first.
  await lose(10_000);
  assert.deepEqual(h.ends, []);
  assert.equal(h.sockets.length, 6);
  // The count restarted at 1, so three more park and the fourth ends. Each stays open just under
  // 10 s, counting the 1 s grace for `host-gone`, during which the steady timer still runs.
  for (let loss = 1; loss <= 3; loss++) {
    await lose(8_999);
  }
  assert.deepEqual(h.ends, []);
  await lose(8_999);
  assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);
});

test("`host-gone` before a one-to-one request's file parks a new join", async (t) => {
  const { request } = await requestAndSender();
  const h = harness(t, { request: oneToOne(request) });
  h.controller.start();
  await openSocket(h);
  pair(h);
  const first = lastJoin(h).attempt;
  h.receive({ t: "host-gone" });
  assert.equal(h.sockets.length, 2, "a new attempt");
  await openSocket(h);
  assert.equal(lastJoin(h).wait, true, "which parks");
  assert.notEqual(lastJoin(h).attempt, first);
  assert.deepEqual(h.ends, []);
});

test("a parked join's dropped socket parks again after a backoff that doubles until `joined`", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // The backoff's jitter at its top, so each wait is the whole of it.
  t.mock.method(Math, "random", () => 1);
  const { request } = await requestAndSender();
  const h = harness(t, { request: oneToOne(request) });
  h.controller.start();
  const dropWaits = async (ms: number) => {
    await openSocket(h);
    const sockets = h.sockets.length;
    h.socket().drop();
    t.mock.timers.tick(ms - 1);
    assert.equal(h.sockets.length, sockets, `nothing before ${ms} ms`);
    t.mock.timers.tick(1);
    assert.equal(h.sockets.length, sockets + 1, `a new attempt at ${ms} ms`);
  };
  await dropWaits(1000);
  await dropWaits(2000);
  await dropWaits(4000);
  // `joined`, then `host-gone`, parks a new join with the backoff back at its start.
  await openSocket(h);
  pair(h);
  h.receive({ t: "host-gone" });
  await dropWaits(1000);
  assert.deepEqual(h.ends, []);
});

test("a paired group's page whose sender sends no offer within 2 minutes ends the pairing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { request, sender } = await requestAndSender();
  const calls: string[] = [];
  const h = harness(t, {
    request: {
      linkId: request.linkId,
      keys: request.keys,
      fields: [{ kind: "text", label: "Note" }],
      from: "",
      group: {
        onPaired: () => calls.push("paired"),
        onEnded: () => calls.push("ended"),
        onFailed: () => calls.push("failed"),
      },
    },
  });
  h.controller.start();
  await openSocket(h);
  pair(h);
  h.receive({ t: "relay", link: request.linkId, data: sender.jobKey });
  await until(() => calls.length > 0, "the group's pairing");
  // An open channel, so only the offer's limit can end it, not the connect timeout.
  h.peers[0]?.options.onOpen(silentChannel(), openInfo());
  t.mock.timers.tick(GROUP_OFFER_MS - 1);
  assert.deepEqual(calls, ["paired"]);
  t.mock.timers.tick(1);
  assert.deepEqual(calls, ["paired", "ended"]);
  assert.equal(h.controller.attempt?.ended, true);
  assert.deepEqual(h.ends, []);
});

/** A sink that counts its aborts. */
function countingSink(): Sink & { aborts: number } {
  const sink = {
    aborts: 0,
    write: async () => {},
    close: async () => undefined,
    abort: async () => {
      sink.aborts++;
    },
  };
  return sink;
}

/**
 * Starts a link's attempt whose recipient takes the offer with `sink`, then loses the connection
 * once the sender heard ACCEPT: receiveFile rejects with the part. The harness's later attempts
 * record each resume's bytes in `resumed` and answer a safety number with `confirm`.
 */
async function loseTakenOffer(
  t: Parameters<typeof harness>[0],
  sink: Sink,
  confirm = async () => true,
) {
  const link = createLink("https://fidant.test");
  const resumed: number[] = [];
  const h = harness(
    t,
    { link: { linkId: link.linkId, secret: link.secret } },
    {
      receive: () => ({
        offer: async () => sink,
        onResume: (_offer, bytes) => resumed.push(bytes),
        onProgress: () => {},
        confirm,
      }),
    },
  );
  h.controller.start();
  await openSocket(h);
  pair(h);
  // The bundle's bytes can't be read, so the sender fails right after ACCEPT, which the part follows.
  await sendBundle(h, { secret: link.secret, size: 100, request: false }).catch(() => {});
  h.peers.at(-1)?.options.onClose("connection-failed");
  return { h, secret: link.secret, resumed };
}

test("a part a lost connection kept resumes on the next attempt", async (t) => {
  const sink = countingSink();
  const { h, secret, resumed } = await loseTakenOffer(t, sink);
  await until(() => h.controller.keeping, "the kept part");
  h.controller.start();
  await openSocket(h);
  pair(h);
  void sendBundle(h, { secret, size: 100, request: false }).catch(() => {});
  await until(() => resumed.length > 0, "the resume");
  assert.deepEqual(resumed, [0]);
  assert.equal(sink.aborts, 0);
});

test("a kept part is discarded once the recipient says the numbers differ, even after the loss", async (t) => {
  const sink = countingSink();
  let answer: ((matches: boolean) => void) | undefined;
  const confirm = () =>
    new Promise<boolean>((resolve) => {
      answer = resolve;
    });
  const { h, secret, resumed } = await loseTakenOffer(t, sink, confirm);
  await until(() => h.controller.keeping, "the kept part");
  h.controller.start();
  await openSocket(h);
  pair(h);
  void sendBundle(h, { secret, size: 100, request: false, check: "12345" }).catch(() => {});
  await until(() => answer !== undefined, "the safety number's question");
  // The attempts' 30 s connect timers are real, armed before the mock, and the mock's clearTimeout
  // ignores them: clear with the real one too, or the leaked timer holds the process open.
  const realClear = clearTimeout;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const mockedClear = clearTimeout;
  t.mock.method(globalThis, "clearTimeout", (id: Parameters<typeof clearTimeout>[0]) => {
    realClear(id);
    mockedClear(id);
  });
  // Lost while the recipient compares: receiveFile hands the part back, and the controller keeps it.
  h.peers.at(-1)?.options.onClose("connection-failed");
  await until(() => h.controller.keeping, "the part kept again");
  answer?.(false);
  await settle();
  t.mock.timers.tick(1000);
  assert.deepEqual(h.ends.at(-1), { type: "error", problem: "lost" });
  assert.equal(h.controller.keeping, false);
  assert.equal(sink.aborts, 1);
  assert.deepEqual(resumed, []);
});

test("a lost connection keeps no part of a bundle whose manifest shows a lone text", async (t) => {
  const item = countingSink();
  const bundle = bundleOf([new File(["hi"], TEXT_NAME, { type: TEXT_TYPE })]);
  const sink = new BundleSink({ size: bundle.size, maxItems: 1, open: async () => [item] });
  // The manifest arrived before the connection was lost.
  await sink.write(new Uint8Array(await bundle.arrayBuffer()));
  const { h } = await loseTakenOffer(t, sink);
  await until(() => item.aborts > 0, "the part's abort");
  assert.equal(h.controller.keeping, false);
});
