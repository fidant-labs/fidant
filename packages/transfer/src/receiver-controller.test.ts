import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { type TestContext, test } from "node:test";
import type { ClientMessage, ServerMessage } from "@fidant/protocol";
import { BUNDLE_NAME, BUNDLE_TYPE, bundleOf, maxGroupBundleBytes } from "./bundle.ts";
import { BundleSink } from "./bundle-sink.ts";
import { createLink } from "./link.ts";
import type { OpenPath, Peer } from "./peer.ts";
import { type Arrived, GROUP_OFFER_MS, type Sink } from "./receive-file.ts";
import {
  ALL_CAPABILITIES,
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
  /** Each relay handed to a peer, in order. */
  relays: string[];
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
  // `certificate: undefined` or `session: undefined` runs without one, as the CLI does.
  overrides: Partial<
    Omit<ReceiverControllerOptions, "link" | "request" | "certificate" | "session">
  > & {
    certificate?: ReceiverControllerOptions["certificate"] | undefined;
    session?: ReceiverControllerOptions["session"] | undefined;
  } = {},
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
    relays: [],
    socket: () => sockets.at(-1) as Socket,
    joins: () =>
      sockets.flatMap((s) => s.sent.filter((m) => m.t === "join")) as Extract<
        ClientMessage,
        { t: "join" }
      >[],
    receive: (message) => h.socket().receive(message),
  };
  const { certificate, session, ...rest } = overrides;
  h.controller = createReceiverController({
    ...target,
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    connect: () => {
      const socket = fakes();
      sockets.push(socket);
      return socket.seams.connect({ url: "wss://fidant.test/signal", relayUrls: undefined });
    },
    createPeer: (options) => {
      const socket = h.socket();
      // The fake peer builds its connection through `rtc`, which the page never passes.
      const peer = socket.seams.createPeer({ ...options, rtc: socket.seams.rtc });
      const handle = peer.handleRelay;
      peer.handleRelay = (data) => {
        h.relays.push(data);
        return handle(data);
      };
      peers.push({
        options: socket.peers.at(-1) as FakePeer,
        peer: peer as Harness["peers"][0]["peer"],
      });
      return peer;
    },
    ...("certificate" in overrides
      ? certificate && { certificate }
      : { certificate: async () => ({}) as RTCCertificate }),
    ...("session" in overrides
      ? session && { session }
      : {
          session: {
            granted: () => h.grants > 0,
            keepGrant: () => {
              h.grants++;
            },
            token: () => undefined,
            keepToken: () => {},
          },
        }),
    capabilities: ALL_CAPABILITIES,
    onEvent: (event) => events.push(event),
    receive: (attempt) => {
      opened.push(attempt);
      return { offer: () => new Promise(() => {}), onResume: () => {}, onProgress: () => {} };
    },
    onEnd: (end) => ends.push(end),
    ...rest,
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

/** What each closed socket said about needing the server, in order. */
const retriesOf = (h: Harness) =>
  h.events.flatMap((event) => (event.type === "socket-closed" ? [event.retries] : []));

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
    path = "direct",
    readable = 0,
    damaged = false,
    signal = new AbortController().signal,
    onChecked = () => {},
  }: {
    secret: string;
    size: number;
    request: boolean;
    check?: string;
    path?: string | Promise<OpenPath | undefined>;
    /** How many of its first bytes can be read, as zeros. The read after them never ends. */
    readable?: number;
    /** The sender's checksum isn't the file's. */
    damaged?: boolean;
    signal?: AbortSignal;
    onChecked?(): void;
  },
  { sender, recipient } = channelPair(),
): Promise<SendResult> {
  const payload = {
    file: {
      name: BUNDLE_NAME,
      type: BUNDLE_TYPE,
      size,
      slice: (start: number, end: number) => ({
        arrayBuffer: () =>
          readable === 0
            ? Promise.reject(new Error("the offer was taken"))
            : end <= readable
              ? Promise.resolve(new ArrayBuffer(end - start))
              : new Promise<ArrayBuffer>(() => {}),
      }),
    },
    from: "",
    // The real one only for a file that can be read whole.
    sha256: Promise.resolve(
      createHash("sha256")
        .update(new Uint8Array(readable < size || damaged ? 0 : size))
        .digest(),
    ),
  };
  const { attempt } = lastJoin(h);
  const result = sendFile({
    channel: sender as unknown as RTCDataChannel,
    maxMessageSize: 65536,
    secret,
    attempt,
    signal,
    onAccepted: () => {},
    onProgress: () => {},
    onChecked,
    ...(check !== undefined && { confirm: Promise.resolve(true) }),
    ...(request ? { form: async () => payload } : payload),
  });
  h.peers
    .at(-1)
    ?.options.onOpen(
      recipient as unknown as RTCDataChannel,
      openInfo(path as string, 65536, check),
    );
  return result;
}

/** No pause after a second `host-gone` in a row. */
const AT_ONCE = { repark: () => 0 };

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

/** Pairs the latest join of a link and waits for its peer. */
async function pairLink(h: Harness, turn = false) {
  const before = h.peers.length;
  pair(h, turn);
  await until(() => h.peers.length > before, "a peer");
  return h.peers.at(-1) as Harness["peers"][0];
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

test("a socket dropped after the answer starts a new attempt, except with the safety number on", async (t) => {
  for (const check of [false, true]) {
    const { h } = await sendLink(t);
    pair(h);
    Object.assign(h.peers[0]?.peer ?? {}, { answered: true, check });
    h.socket().drop();
    await settle();
    assert.equal(h.sockets.length, check ? 1 : 2);
    assert.deepEqual(h.ends, check ? [{ type: "error", problem: "lost" }] : []);
  }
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
  assert.deepEqual(h.events, [
    { type: "socket-connecting" },
    { type: "waiting" },
    { type: "socket-open" },
    { type: "join" },
  ]);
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
  h.controller.pin("another sender", true);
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
      h.controller.pin("another sender", true);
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

test("the 30 s timeout waits for the sender only after an answer, on a connection that isn't up", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const [answered, connected, waits] of [
    [true, false, true],
    [true, true, false],
    [false, false, false],
  ] as const) {
    const { h } = await sendLink(t);
    pair(h);
    const { link, attempt } = lastJoin(h);
    h.receive({ t: "turn-up", link, attempt });
    Object.assign(h.peers[0]?.peer ?? {}, { answered, connected });
    t.mock.timers.tick(30_000);
    const label = `answered ${answered}, connected ${connected}`;
    assert.equal(h.events.at(-1)?.type === "relay-wait", waits, label);
    assert.deepEqual(h.ends, waits ? [] : [{ type: "error", problem: "lost" }], label);
  }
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
    assert.equal(h.sockets.length, rejoin + 1);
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
  pair(h);
  const again = silentChannel();
  h.peers.at(-1)?.options.onOpen(again, openInfo());
  again.dispatchEvent(new Event("close"));
  await settle();
  h.receive({ t: "host-gone" });
  assert.equal(h.sockets.length, 3, "a new attempt waits for the sender");
  t.mock.timers.tick(15_000);
  assert.deepEqual(h.ends.at(-1), { type: "error", problem: "left" });
});

/** Where a link's recipient can be when its sender's socket drops, before Receive. */
const BEFORE_RECEIVE = {
  "a peer that never answered": () => {},
  "the wait for our relay": (h: Harness) => {
    const { link, attempt } = lastJoin(h);
    h.receive({ t: "turn-up", link, attempt });
    h.peers.at(-1)?.options.onSetupStalled?.();
    assert.equal(h.events.at(-1)?.type, "relay-wait");
  },
  "an open offer": (h: Harness) => h.peers.at(-1)?.options.onOpen(silentChannel(), openInfo()),
} as const;

for (const [where, reach] of Object.entries(BEFORE_RECEIVE)) {
  test(`a link's recipient waits 15 s for a sender whose socket dropped, from ${where}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    for (const back of [true, false]) {
      const { h } = await sendLink(t);
      pair(h);
      reach(h);
      const sockets = h.sockets.length;
      h.receive({ t: "host-gone" });
      await until(() => h.sockets.length > sockets, "the new attempt");
      assert.equal(h.events.findLast((e) => e.type !== "peer-closed")?.type, "connecting");
      await openSocket(h);
      assert.equal(lastJoin(h).wait, true, "which the server holds until the sender is back");
      t.mock.timers.tick(14_999);
      assert.deepEqual(h.ends, []);
      if (back) {
        pair(h);
        assert.equal(h.peers.length, 2);
        t.mock.timers.tick(29_999);
        assert.deepEqual(h.ends, [], "the sender's return ends the wait");
        // A later drop gets a wait of its own.
        h.receive({ t: "host-gone" });
        await openSocket(h);
        t.mock.timers.tick(14_999);
        assert.deepEqual(h.ends, []);
      }
      t.mock.timers.tick(1);
      assert.deepEqual(h.ends, [{ type: "error", problem: "left" }]);
      t.mock.timers.tick(60_000);
      assert.equal(h.ends.length, 1);
    }
  });
}

test("a recipient's own drops and a held waiting place don't make the wait for the sender longer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { h } = await sendLink(t);
  pair(h);
  h.receive({ t: "host-gone" });
  await openSocket(h);
  h.receive({ t: "refused", reason: "busy" });
  t.mock.timers.tick(5000);
  assert.equal(h.sockets.at(-1)?.sent.length, 2, "the same join again");
  h.socket().drop();
  t.mock.timers.tick(1000);
  assert.equal(h.sockets.length, 3);
  await openSocket(h);
  assert.equal(lastJoin(h).wait, true);
  t.mock.timers.tick(8999);
  assert.deepEqual(h.ends, []);
  t.mock.timers.tick(1);
  assert.deepEqual(h.ends, [{ type: "error", problem: "left" }]);
});

test("a link the server doesn't know is waited for only once it had a sender", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const dead = await sendLink(t);
  dead.h.receive({ t: "refused", reason: "unknown" });
  assert.deepEqual(dead.h.ends, [{ type: "error", problem: "unknown" }]);

  // Both sockets drop at once, and the recipient's is back first.
  const { h, linkId } = await sendLink(t);
  pair(h);
  h.receive({ t: "relay", link: linkId, data: "signal" });
  h.socket().drop();
  await openSocket(h);
  assert.equal(lastJoin(h).wait, undefined, "after a restart the server says `starting`");
  h.receive({ t: "refused", reason: "unknown" });
  assert.deepEqual(h.ends, []);
  assert.equal(lastJoin(h).wait, true);
  assert.equal(h.sockets.length, 2, "on the same socket");
  pair(h);
  assert.equal(h.peers.length, 2);
  t.mock.timers.tick(15_000);
  assert.deepEqual(h.ends, []);
  // From the sender it means that it dropped the link.
  const gone = { type: "error", problem: "unknown" };
  h.receive({ t: "refused", reason: "unknown" });
  assert.deepEqual(h.ends, [gone]);
  // Try again hears it at once.
  h.controller.start();
  await openSocket(h);
  h.receive({ t: "refused", reason: "unknown" });
  assert.deepEqual(h.ends, [gone, gone]);
});

test("a link still held by the connection that was lost is asked for every 5 s, for 30 s", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { h, linkId } = await sendLink(t);
  pair(h);
  h.receive({ t: "relay", link: linkId, data: "signal" });
  h.socket().drop();
  await openSocket(h);
  for (let retry = 1; retry <= 5; retry++) {
    h.receive({ t: "refused", reason: "busy" });
    assert.deepEqual(h.ends, []);
    t.mock.timers.tick(5000);
    assert.equal(h.sockets.length, 2 + retry);
    await openSocket(h);
  }
  h.receive({ t: "refused", reason: "busy" });
  t.mock.timers.tick(5000);
  assert.deepEqual(h.ends, [{ type: "error", problem: "busy" }]);
  assert.equal(h.sockets.length, 7);
});

test("the offer and a safety number are asked again on the new connection", async (t) => {
  const link = createLink("https://fidant.test");
  const numbers: string[] = [];
  const sizes: { size: number }[] = [];
  const h = harness(
    t,
    { link: { linkId: link.linkId, secret: link.secret } },
    {
      receive: (attempt, key, path) => ({
        ...offers(sizes)(attempt, key, path),
        confirm: async (number) => {
          numbers.push(number);
          return true;
        },
      }),
    },
  );
  h.controller.start();
  for (const check of ["123 456", "654 321"]) {
    await openSocket(h);
    pair(h);
    sendBundle(h, { secret: link.secret, size: 100, request: false, check }).catch(() => {});
    await until(() => sizes.length === numbers.length && numbers.at(-1) === check, "the offer");
    const sockets = h.sockets.length;
    h.receive({ t: "host-gone" });
    await until(() => h.sockets.length > sockets, "the new attempt");
  }
  assert.deepEqual(numbers, ["123 456", "654 321"]);
  assert.deepEqual(h.ends, []);
});

test("someone who leaves after each answer gets 5 connections with a link's safety number, then needs start()", async (t) => {
  const { h } = await sendLink(t, { delays: AT_ONCE });
  const leave = async (check: boolean, message: ServerMessage = { t: "host-gone" }) => {
    pair(h);
    Object.assign(h.peers.at(-1)?.peer ?? {}, { answered: true, check });
    const sockets = h.sockets.length;
    h.receive(message);
    if (h.sockets.length > sockets) {
      await openSocket(h);
    }
  };
  for (let i = 0; i < 6; i++) {
    await leave(false);
  }
  for (let i = 0; i < 4; i++) {
    await leave(true, i % 2 ? { t: "refused", reason: "turn" } : undefined);
  }
  assert.deepEqual(h.ends, []);
  assert.equal(h.sockets.length, 11);
  await leave(true);
  assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);
  assert.equal(h.sockets.length, 11, "no sixth connection by itself");
});

// The page declines with undefined, and `fidant receive` with an end.
for (const answer of [undefined, { type: "declined" }] as const) {
  test(`an offer declined with ${answer?.type} just before the sender's socket drops stays declined`, async (t) => {
    const link = createLink("https://fidant.test");
    let decline: (() => void) | undefined;
    const h = harness(
      t,
      { link: { linkId: link.linkId, secret: link.secret } },
      {
        receive: () => ({
          offer: () =>
            new Promise((resolve) => {
              decline = () => resolve(answer);
            }),
          onResume: () => {},
          onProgress: () => {},
        }),
      },
    );
    h.controller.start();
    await openSocket(h);
    pair(h);
    let heard: string | undefined;
    sendBundle(h, { secret: link.secret, size: 100, request: false }).then(
      (result) => {
        heard = result.type;
      },
      () => {},
    );
    await until(() => decline !== undefined, "the offer");
    decline?.();
    await Promise.resolve();
    h.receive({ t: "host-gone" });
    await until(() => h.ends.length > 0, "the end");
    assert.deepEqual(h.ends, [{ type: "declined" }]);
    assert.equal(h.sockets.length, 1);
    await until(() => heard !== undefined, "the sender's answer");
    assert.equal(heard, "declined");
  });
}

test("a safety number counts as confirmed once both said it matches, before any offer", async (t) => {
  const link = createLink("https://fidant.test");
  const sizes: { size: number }[] = [];
  const own = Promise.withResolvers<boolean>();
  const h = harness(
    t,
    { link: { linkId: link.linkId, secret: link.secret } },
    { receive: (...args) => ({ ...offers(sizes)(...args), confirm: () => own.promise }) },
  );
  h.controller.start();
  await openSocket(h);
  pair(h);
  // The sender stops between the check and its offer.
  const stop = new AbortController();
  sendBundle(h, {
    secret: link.secret,
    size: 100,
    request: false,
    check: "123 456",
    signal: stop.signal,
    onChecked: () => stop.abort(),
  }).catch(() => {});
  await settle();
  assert.equal(h.controller.attempt?.unconfirmed, true);
  own.resolve(true);
  await until(() => stop.signal.aborted, "the sender's check");
  await until(() => h.controller.attempt?.unconfirmed === false, "the recipient's check");
  assert.deepEqual(sizes, []);
});

test("a number said to differ just before the sender's socket drops ends as differs", async (t) => {
  const link = createLink("https://fidant.test");
  let said = false;
  const h = harness(
    t,
    { link: { linkId: link.linkId, secret: link.secret } },
    {
      receive: (...args) => ({
        ...offers([])(...args),
        confirm: async () => {
          said = true;
          return false;
        },
      }),
    },
  );
  h.controller.start();
  await openSocket(h);
  pair(h);
  sendBundle(h, { secret: link.secret, size: 100, request: false, check: "123 456" }).catch(
    () => {},
  );
  await until(() => said, "the answer");
  await Promise.resolve();
  h.receive({ t: "host-gone" });
  assert.deepEqual(h.ends, [{ type: "error", problem: "differs" }]);
  assert.equal(h.sockets.length, 1);
});

for (const [who, begin] of [
  ["the page", sendLink],
  [
    "fidant receive",
    (t: TestContext, overrides: Partial<ReceiverControllerOptions>) =>
      carryLink(t, { accepted: false }, overrides),
  ],
] as const) {
  test(`a link whose offer had the safety number takes no later one without it (${who})`, async (t) => {
    for (const reached of ["answered", "opened"] as const) {
      let shown = 0;
      const { h } = await begin(t, {
        receive: (...args) => {
          shown++;
          return { ...offers([])(...args), confirm: () => new Promise(() => {}) };
        },
      });
      const connect = async (check: boolean, opens = true) => {
        const { options, peer } = await pairLink(h);
        Object.assign(peer, { answered: true, check });
        if (opens) {
          options.onOpen(silentChannel(), openInfo("direct", 65536, check ? "123 456" : undefined));
        }
      };
      await connect(true, reached === "opened");
      const before = shown;
      h.receive({ t: "host-gone" });
      await until(() => h.sockets.length > 1, "the new attempt");
      await openSocket(h);
      await connect(false);
      const missing = { type: "error", problem: "no-number" };
      assert.deepEqual(h.ends, [missing]);
      // Try again keeps it in mind, and takes the sender that has the number.
      h.controller.start();
      await openSocket(h);
      await connect(false);
      assert.deepEqual(h.ends, [missing, missing]);
      assert.equal(shown, before, "nothing about the file showed");
      h.controller.start();
      await openSocket(h);
      await connect(true);
      assert.equal(shown, before + 1);
    }
  });
}

test("a link that never had the safety number is taken without one, also after Try again", async (t) => {
  const { h } = await sendLink(t);
  for (const sockets of [1, 2]) {
    pair(h);
    h.peers.at(-1)?.options.onOpen(silentChannel(), openInfo());
    await settle();
    assert.equal(h.opened.length, sockets);
    h.controller.start();
    await openSocket(h);
  }
  assert.deepEqual(h.ends, []);
});

test("a second `host-gone` in a row with no open channel between makes the next attempt wait", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const asked: number[] = [];
  const { h } = await sendLink(t, {
    delays: {
      repark: (failures: number) => {
        asked.push(failures);
        return 100;
      },
    },
  });
  const leave = async (waits: boolean) => {
    pair(h);
    const sockets = h.sockets.length;
    h.receive({ t: "host-gone" });
    assert.equal(h.sockets.length, waits ? sockets : sockets + 1);
    if (waits) {
      assert.equal(h.events.findLast((e) => e.type !== "peer-closed")?.type, "connecting");
      t.mock.timers.tick(99);
      assert.equal(h.sockets.length, sockets);
      t.mock.timers.tick(1);
      assert.equal(h.sockets.length, sockets + 1);
    }
    await openSocket(h);
  };
  await leave(false);
  await leave(true);
  await leave(true);
  assert.deepEqual(asked, [0, 1]);
  // An open channel starts the count over.
  pair(h);
  h.peers.at(-1)?.options.onOpen(silentChannel(), openInfo());
  const sockets = h.sockets.length;
  h.receive({ t: "host-gone" });
  await until(() => h.sockets.length > sockets, "the new attempt");
  await openSocket(h);
  await leave(false);
  await leave(true);
  // And so does Try again.
  h.controller.start();
  await openSocket(h);
  await leave(false);
  assert.deepEqual(asked, [0, 1, 0]);
  assert.deepEqual(h.ends, []);
});

test("a page that missed the sender's grant starts with the relay once `joined` has it", async (t) => {
  const { h } = await sendLink(t);
  pair(h);
  const { link, attempt } = lastJoin(h);
  h.receive({ t: "turn-up", link, attempt });
  Object.assign(h.peers[0]?.peer ?? {}, { answered: true });
  // The sender's `turn` goes to the socket that died.
  h.socket().drop();
  await openSocket(h);
  pair(h, true);
  assert.deepEqual(
    h.peers.map((p) => p.options.relayFromStart),
    [false, true],
  );
  assert.equal(h.grants, 1, "and a reload keeps it");
});

const lose = (h: Harness, reason: "connection-failed" | "signal-failed") =>
  h.peers[0]?.options.onClose(reason);
/** How a page's first connection ends after its answer, and whether that means that it failed to connect. */
const NEVER_OPENED: Record<
  string,
  [boolean, (t: TestContext, h: Harness, linkId: string) => void]
> = {
  "the sender gave up": [
    true,
    (_t, h, linkId) => {
      h.receive({ t: "relay", link: linkId, data: "signal" });
      h.receive({ t: "refused", reason: "drop" });
    },
  ],
  "the connect timeout": [true, (t) => t.mock.timers.tick(30_000)],
  "a failed peer": [
    true,
    (t, h) => {
      lose(h, "connection-failed");
      t.mock.timers.tick(1000);
    },
  ],
  // Which starts a new attempt without an end of this one.
  "a failed peer, then `host-gone`": [
    true,
    (_t, h) => {
      lose(h, "connection-failed");
      h.receive({ t: "host-gone" });
    },
  ],
  "its own dropped socket": [false, (_t, h) => h.socket().drop()],
  "a signal that couldn't go out": [
    false,
    (t, h) => {
      lose(h, "signal-failed");
      t.mock.timers.tick(1000);
    },
  ],
};

for (const [how, [failed, end]] of Object.entries(NEVER_OPENED)) {
  test(`after a connection with the relay on offer that ended by ${how}, the next starts ${failed ? "with" : "without"} it`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    // Without it on offer, a failed connection says nothing about a later grant.
    for (const turn of [true, false]) {
      const { h, linkId } = await sendLink(t);
      pair(h, turn);
      // With the safety number, a dropped socket ends the attempt.
      Object.assign(h.peers[0]?.peer ?? {}, { answered: true, check: true });
      end(t, h, linkId);
      h.controller.start();
      await openSocket(h);
      pair(h, true);
      assert.deepEqual(
        h.peers.map((p) => p.options.relayFromStart),
        [false, failed && turn],
      );
    }
  });
}

test("a grant the page missed counts only for the sender that made it", async (t) => {
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const { jobKey } = await joinRequest(parsed);
  for (const same of [true, false]) {
    const h = harness(t, { request: oneToOne(request) });
    h.controller.start();
    await openSocket(h);
    pair(h);
    const { link, attempt } = lastJoin(h);
    h.receive({ t: "turn-up", link, attempt });
    h.receive({ t: "relay", link, data: jobKey });
    await until(() => h.peers.length === 1, "the peer");
    h.socket().drop();
    await openSocket(h);
    pair(h, true);
    const next = same ? jobKey : (await joinRequest(parsed)).jobKey;
    h.receive({ t: "relay", link, data: next });
    await until(() => h.peers.length === 2, "the next peer");
    assert.equal(h.peers[1]?.options.relayFromStart, same);
  }
});

test("a one-person request whose socket dropped after its answer waits again", async (t) => {
  const { request, sender } = await requestAndSender();
  const h = harness(t, { request: oneToOne(request) });
  h.controller.start();
  await pairRequest(h, request.linkId, sender.jobKey);
  h.socket().drop();
  await openSocket(h);
  assert.equal(lastJoin(h).wait, true);
  assert.deepEqual(h.ends, []);
});

test("nothing waits for a link's sender once it is back, the run ended or started over", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const over: Record<string, (h: Harness, linkId: string) => number> = {
    "Try again": (h) => {
      h.controller.start();
      return 0;
    },
    close: (h) => {
      void h.controller.close();
      return 0;
    },
    "an end": (h) => {
      h.receive({ t: "error", code: "bad-message" });
      return 1;
    },
  };
  for (const [how, end] of Object.entries(over)) {
    let waits = 0;
    const { h, linkId } = await sendLink(t, {
      limit: (ms: number, run: () => void) => {
        const timer = setTimeout(run, ms);
        waits++;
        return () => {
          clearTimeout(timer);
          waits--;
        };
      },
    });
    pair(h);
    h.receive({ t: "host-gone" });
    await openSocket(h);
    assert.equal(waits, 1);
    const ends = end(h, linkId);
    assert.equal(waits, 0, `${how} stops the wait, so a process can exit`);
    t.mock.timers.tick(15_000);
    assert.equal(h.ends.length, ends, how);
  }
  // A `busy` wait goes on at `joined`, which a sender that still holds the lost connection gets too.
  const { h, linkId } = await sendLink(t);
  pair(h);
  h.receive({ t: "relay", link: linkId, data: "signal" });
  h.socket().drop();
  await openSocket(h);
  h.receive({ t: "refused", reason: "busy" });
  t.mock.timers.tick(5000);
  await openSocket(h);
  pair(h);
  h.receive({ t: "relay", link: linkId, data: "signal" });
  h.peers.at(-1)?.options.onOpen(silentChannel(), openInfo());
  t.mock.timers.tick(30_000);
  assert.deepEqual(h.ends, []);
});

test("a sender that leaves an open offer again and again counts as no grant of the relay", async (t) => {
  const { h } = await sendLink(t);
  for (let i = 1; i <= 6; i++) {
    pair(h, true);
    h.peers.at(-1)?.options.onOpen(silentChannel(), openInfo());
    h.receive({ t: "host-gone" });
    await until(() => h.sockets.length > i, "the new attempt");
    await openSocket(h);
  }
  assert.deepEqual(h.ends, []);
  assert.ok(h.peers.every((p) => p.options.relayFromStart === false));
});

test("an emailed link's sender that left, or is unknown, isn't waited for", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const link = createLink("https://fidant.test");
  const mark = "MMMMMMMMMMMMMMMMMMMMMA";
  const session = {
    granted: () => false,
    keepGrant: () => {},
    token: () => "TTTTTTTTTTTTTTTTTTTTTA",
    keepToken: () => {},
  };
  const start = async () => {
    const h = harness(t, { link: { linkId: link.linkId, secret: link.secret, mark } }, { session });
    h.controller.start();
    await openSocket(h);
    h.receive({ t: "gate", link: link.linkId, to: "a***@example.com" });
    pair(h);
    return h;
  };
  const gone = await start();
  gone.receive({ t: "host-gone" });
  assert.deepEqual(gone.ends, [{ type: "error", problem: "left" }]);

  const unknown = await start();
  unknown.receive({ t: "relay", link: link.linkId, data: "signal" });
  unknown.socket().drop();
  await openSocket(unknown);
  unknown.receive({ t: "gate", link: link.linkId, to: "a***@example.com" });
  unknown.receive({ t: "refused", reason: "unknown" });
  assert.deepEqual(unknown.ends, [{ type: "error", problem: "unknown" }]);
});

test("a page whose sender allowed the relay up front starts without it, also after its socket dropped", async (t) => {
  const { h } = await sendLink(t);
  for (let i = 0; i < 2; i++) {
    pair(h, true);
    h.socket().drop();
    await openSocket(h);
  }
  assert.deepEqual(
    h.peers.map((p) => p.options.relayFromStart),
    [false, false],
  );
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
        listed: new Map(),
        onPaired: () => calls.push("paired"),
        onEnded: (end) => calls.push(`ended: ${end.type}`),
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
  assert.deepEqual(calls, ["paired", "ended: received"]);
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
  for (const { size, gone, dropped } of [
    { size: cap + 1, gone: false, dropped: false },
    { size: cap + 1, gone: true, dropped: false },
    { size: cap + 1, gone: true, dropped: true },
    { size: cap, gone: false, dropped: false },
  ]) {
    const request = await createRequest("https://fidant.test");
    const parsed = parseRequestLink(request.url);
    assert.ok(parsed);
    const sender = await joinRequest(parsed);
    const calls: string[] = [];
    const groupEnds: unknown[] = [];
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
            listed: new Map(),
            onPaired: () => calls.push("paired"),
            onEnded: (end) => {
              calls.push("ended");
              groupEnds.push(end);
            },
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
    if (gone) {
      // The server says that the sender left while DECLINE is being sent.
      let declinedAs: ReceiverEnd | undefined;
      Object.defineProperty(h.controller.attempt, "declinedAs", {
        get: () => declinedAs,
        set(end: ReceiverEnd) {
          declinedAs = end;
          h.receive({ t: "host-gone" });
          if (dropped) {
            h.peers[0]?.options.onClose("channel-closed");
          }
        },
      });
    }
    const channels = channelPair();
    const result = sendBundle(h, { secret: sender.link.secret, size, request: true }, channels);
    if (size > cap) {
      await until(() => offered.length > 0 || calls.length > 1, "the group's end");
      assert.deepEqual(offered, [], "offer never sees it");
      assert.deepEqual(calls, ["paired", "ended"]);
      assert.deepEqual(groupEnds, [{ type: "failed", reason: "too-big" }]);
      assert.equal(h.controller.attempt?.ended, true);
      const fake = h.socket().peers[0];
      if (dropped) {
        channels.sender.close();
        await assert.rejects(result);
        assert.equal(fake?.closed, true);
        continue;
      }
      assert.deepEqual(await result, { type: "declined" }, "the sender sees DECLINE");
      assert.equal(fake?.closed, false, "the peer lingers, so a lost DECLINE is sent again");
      channels.sender.close();
      await settle();
      assert.equal(fake?.closed, true);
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

/** Pairs the latest parked join with `jobKey` and returns the peer, whose answer went out if `answered`. */
async function pairRequest(h: Harness, linkId: string, jobKey: string, answered = true) {
  await openSocket(h);
  const before = h.peers.length;
  pair(h);
  h.receive({ t: "relay", link: linkId, data: jobKey });
  await until(() => h.peers.length > before, "the peer after the sender key");
  const made = h.peers.at(-1) as Harness["peers"][0];
  made.peer.answered = answered;
  return made.options;
}

test("the path given to receive resolves once the attempt ended or the controller closed", async (t) => {
  for (const over of ["ended", "closed"] as const) {
    const paths: string[] = [];
    const { h } = await sendLink(t, {
      receive: (
        _attempt: ReceiverAttempt,
        _senderKey: string | undefined,
        path: Promise<string>,
      ) => {
        void path.then((read) => paths.push(read));
        return { offer: () => new Promise(() => {}), onResume: () => {}, onProgress: () => {} };
      },
    });
    pair(h);
    const { promise, resolve } = Promise.withResolvers<"relay">();
    h.peers[0]?.options.onOpen(silentChannel(), { ...openInfo(), path: promise });
    if (over === "ended") {
      h.controller.attempt?.end({ type: "stopped" });
    } else {
      void h.controller.close();
    }
    resolve("relay");
    await settle();
    assert.deepEqual(paths, ["relay"], over);
  }
});

test("a request's events tell a sender that allowed our relay from one that left while asked", async (t) => {
  for (const [answer, next] of [
    [{ t: "refused", reason: "turn" }, ["relay-allowed", "waiting"]],
    [{ t: "host-gone" }, ["waiting"]],
  ] as const) {
    const { request, sender } = await requestAndSender();
    const h = harness(t, {
      request: {
        linkId: request.linkId,
        keys: request.keys,
        fields: [{ kind: "text", label: "Note" }],
        from: "",
        onSenderKey() {},
      },
    });
    h.controller.start();
    const peer = await pairRequest(h, request.linkId, sender.jobKey);
    assert.deepEqual(
      h.events.filter((event) => event.type === "sender"),
      [{ type: "sender", key: sender.jobKey }],
    );
    const { attempt = "" } = h.joins().at(-1) ?? {};
    h.receive({ t: "turn-up", link: request.linkId, attempt });
    peer.onSetupStalled?.();
    assert.equal(h.events.at(-1)?.type, "relay-wait");
    const before = h.events.length;
    h.receive(answer);
    assert.deepEqual(
      h.events
        .slice(before)
        .map((event) => event.type)
        .filter((type) => type === "relay-allowed" || type === "waiting"),
      next,
    );
  }
});

/**
 * Pairs the latest parked join with `jobKey`, opens its channel, runs `whileOpen` on its peer,
 * keeps it open `openMs`, then loses it before any offer and waits out the 1 s grace for `host-gone`.
 */
async function loseBeforeOffer(
  t: { mock: { timers: { tick(ms: number): void } } },
  h: Harness,
  {
    linkId,
    jobKey,
    openMs = 0,
    whileOpen,
  }: { linkId: string; jobKey: string; openMs?: number; whileOpen?: (peer: FakePeer) => void },
): Promise<void> {
  const peer = await pairRequest(h, linkId, jobKey, false);
  const channel = silentChannel();
  peer.onOpen(channel, openInfo());
  if (whileOpen) {
    whileOpen(peer);
  }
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

for (const afterLoss of ["ask", "continue"] as const) {
  test(`someone who leaves after each answer gets 5 connections from a one-to-one request, then needs start() (${afterLoss})`, async (t) => {
    const { request, sender } = await requestAndSender();
    const run = afterLoss === "continue" ? { afterLoss, accepted: () => false } : {};
    const h = harness(t, { request: oneToOne(request) }, { ...run, delays: AT_ONCE });
    const attack = async (message: ServerMessage, answered = true) => {
      await pairRequest(h, request.linkId, sender.jobKey, answered);
      h.receive(message);
    };
    h.controller.start();
    // The other end learns no number before the answer, so these don't count.
    for (let i = 0; i < 6; i++) {
      await attack({ t: "host-gone" }, false);
    }
    for (let i = 0; i < 4; i++) {
      await attack(i % 2 ? { t: "refused", reason: "turn" } : { t: "host-gone" });
    }
    assert.deepEqual(h.ends, []);
    assert.equal(h.sockets.length, 11);
    await attack({ t: "host-gone" });
    assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);
    assert.equal(h.sockets.length, 11, "no sixth connection by itself");

    h.controller.start();
    await attack({ t: "host-gone" });
    assert.equal(h.ends.length, 1);
    assert.equal(h.sockets.length, 13, "a click starts the count over");
  });
}

test("a one-to-one request's connections count until the requester says the number matches", async (t) => {
  const { request, sender } = await requestAndSender();
  const h = harness(t, { request: oneToOne(request) }, { delays: AT_ONCE });
  h.controller.start();
  const leave = async () => {
    await pairRequest(h, request.linkId, sender.jobKey);
    h.receive({ t: "host-gone" });
  };
  for (let i = 0; i < 4; i++) {
    await leave();
  }
  // Said to differ: the key is pinned, and the count goes on.
  h.controller.pin(sender.jobKey, false);
  await pairRequest(h, request.linkId, sender.jobKey);
  h.controller.pin(sender.jobKey, true);
  for (let i = 0; i < 6; i++) {
    h.receive({ t: "host-gone" });
    await pairRequest(h, request.linkId, sender.jobKey);
  }
  assert.deepEqual(h.ends, []);

  // Wait for a new sender clears the match but not the count: 4 before it, so the next one is the fifth.
  h.controller.unpin();
  const sockets = h.sockets.length;
  h.receive({ t: "host-gone" });
  assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);
  assert.equal(h.sockets.length, sockets);
});

test("a one-to-one request's connections count no more once an offer is taken", async (t) => {
  const { request, sender } = await requestAndSender();
  const h = harness(
    t,
    { request: oneToOne(request) },
    {
      receive: () => ({
        offer: async () => countingSink(),
        onResume: () => {},
        onProgress: () => {},
      }),
      afterLoss: "continue",
      accepted: () => false,
      delays: AT_ONCE,
    },
  );
  h.controller.start();
  await pairRequest(h, request.linkId, sender.jobKey);
  sendBundle(h, { secret: sender.link.secret, size: 100, request: true }).catch(() => {});
  await until(() => h.controller.pinned, "the take");
  for (let i = 0; i < 8; i++) {
    h.receive({ t: "host-gone" });
    await pairRequest(h, request.linkId, sender.jobKey);
  }
  assert.deepEqual(h.ends, []);
});

test("a one-to-one request's fifth answered connection lost before the offer ends once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { request, sender } = await requestAndSender();
  const h = harness(t, { request: oneToOne(request) }, { delays: AT_ONCE });
  h.controller.start();
  for (let i = 0; i < 4; i++) {
    await pairRequest(h, request.linkId, sender.jobKey);
    h.receive({ t: "host-gone" });
  }
  const peer = await pairRequest(h, request.linkId, sender.jobKey);
  const channel = silentChannel();
  peer.onOpen(channel, openInfo());
  channel.dispatchEvent(new Event("close"));
  await settle();
  t.mock.timers.tick(1000);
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
  // The count restarted at 1, so three more park and the fourth ends. Each is lost at 9.5 s, and
  // the steady timer stops with it, though the 1 s grace for `host-gone` ends past 10 s.
  for (let loss = 1; loss <= 3; loss++) {
    await lose(9_500);
  }
  assert.deepEqual(h.ends, []);
  await lose(9_500);
  assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);
});

test("a one-to-one request's stalled channel isn't steady until ICE connects again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { request, sender } = await requestAndSender();
  const h = harness(t, { request: oneToOne(request) });
  h.controller.start();
  const base = { linkId: request.linkId, jobKey: sender.jobKey };
  for (let loss = 1; loss <= 4; loss++) {
    await loseBeforeOffer(t, h, base);
  }
  // Open 10 s in all, but stalled from 2 s: the readyState still reads "open" during the restart.
  const stall = (peer: FakePeer) => {
    t.mock.timers.tick(2_000);
    assert.equal(peer.onStalled?.(), true, "the restart runs");
  };
  await loseBeforeOffer(t, h, { ...base, openMs: 8_000, whileOpen: stall });
  assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }], "the fifth loss ends it");
});

test("a one-to-one request's channel connected again after a stall is steady 10 s later", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { request, sender } = await requestAndSender();
  const h = harness(t, { request: oneToOne(request) });
  h.controller.start();
  const base = { linkId: request.linkId, jobKey: sender.jobKey };
  for (let loss = 1; loss <= 4; loss++) {
    await loseBeforeOffer(t, h, base);
  }
  // Stalled at 9 s, connected again at 12 s: the 10 s count from the reconnect, not the open.
  const restart = (peer: FakePeer) => {
    t.mock.timers.tick(9_000);
    peer.onStalled?.();
    t.mock.timers.tick(3_000);
    peer.onConnected?.();
    t.mock.timers.tick(9_500);
    assert.equal(h.sockets.length, 5, "no new attempt yet");
  };
  await loseBeforeOffer(t, h, { ...base, openMs: 500, whileOpen: restart });
  assert.deepEqual(h.ends, [], "the count started over");
  assert.equal(h.sockets.length, 6);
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

test("a closed socket says whether the request still needs the server", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { request, sender } = await requestAndSender();
  const h = harness(t, { request: oneToOne(request) });
  const retries = () => retriesOf(h);
  h.controller.start();
  // A server that was never there, then one that goes while the join waits.
  h.socket().drop();
  await openSocket(h);
  h.socket().drop();
  assert.deepEqual(retries(), [true, true]);
  t.mock.timers.tick(1000);
  await openSocket(h);
  pair(h);
  h.receive({ t: "relay", link: request.linkId, data: sender.jobKey });
  await until(() => h.peers.length > 0, "the peer");
  h.peers.at(-1)?.options.onOpen?.(silentChannel(), openInfo("direct"));
  h.socket().drop();
  assert.deepEqual(retries(), [true, true, false], "an open channel goes on without the server");
});

test("a closed socket of an ended attempt, or one the page closed, needs no server", async (t) => {
  const { request } = await requestAndSender();
  const h = harness(t, { request: oneToOne(request) });
  h.controller.start();
  await openSocket(h);
  h.socket().drop(1000, true);
  h.controller.attempt?.end({ type: "stopped" });
  h.socket().drop();
  assert.deepEqual(retriesOf(h), [false, false]);
});

test("socket-connecting comes with each new socket, not with the pause before one", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { request, sender } = await requestAndSender();
  const h = harness(t, { request: oneToOne(request) }, { delays: { repark: () => 30_000 } });
  const connecting = () => h.events.filter((e) => e.type === "socket-connecting").length;
  h.controller.start();
  assert.equal(connecting(), 1);
  // The first host-gone joins again at once, and the second pauses first.
  await pairRequest(h, request.linkId, sender.jobKey, false);
  h.receive({ t: "host-gone" });
  assert.equal(connecting(), 2);
  await pairRequest(h, request.linkId, sender.jobKey, false);
  h.receive({ t: "host-gone" });
  t.mock.timers.tick(29_999);
  assert.equal(connecting(), 2);
  t.mock.timers.tick(1);
  assert.equal(connecting(), 3);
  assert.equal(h.sockets.length, 3);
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
        listed: new Map(),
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
  path = "direct",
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
  await sendBundle(h, { secret: link.secret, size: 100, request: false, path }).catch(() => {});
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

/**
 * A run whose sender's END has matched and whose sink is closing until `close` settles it. `cut`
 * ends the sender's channel and connection. `keeps`: the run has the `arrived` hook.
 */
async function closeSink(
  t: Parameters<typeof harness>[0],
  { keeps = true, target = "link" }: { keeps?: boolean; target?: "link" | "group" } = {},
) {
  const link = createLink("https://fidant.test");
  const closing = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<undefined>();
  const arrived: Arrived[] = [];
  const received: Arrived[] = [];
  const overrides: Partial<ReceiverControllerOptions> = {
    delays: { hostGoneGrace: 5, linger: 5 },
    receive: () => ({
      offer: async () => ({
        ...countingSink(),
        close: () => {
          closing.resolve();
          return closed.promise;
        },
      }),
      onResume: () => {},
      onProgress: () => {},
      received: (result) => received.push(result),
      ...(keeps && { arrived: (result) => arrived.push(result) }),
    }),
  };
  const channels = channelPair();
  const size = 100;
  const send = (h: Harness, secret: string, request: boolean) =>
    void sendBundle(h, { secret, size, request, readable: size }, channels).catch(() => {});
  let h: Harness;
  const ended: ReceiverEnd[] = [];
  if (target === "link") {
    h = harness(t, { link: { linkId: link.linkId, secret: link.secret } }, overrides);
    h.controller.start();
    await openSocket(h);
    pair(h);
    send(h, link.secret, false);
  } else {
    const { request, sender } = await requestAndSender();
    h = harness(
      t,
      {
        request: {
          linkId: request.linkId,
          keys: request.keys,
          fields: [{ kind: "text", label: "Note" }],
          from: "",
          group: {
            listed: new Map(),
            onPaired: () => {},
            onEnded: (end) => ended.push(end),
            onFailed: () => {},
          },
        },
      },
      overrides,
    );
    h.controller.start();
    await pairRequest(h, request.linkId, sender.jobKey);
    send(h, sender.link.secret, true);
  }
  await closing.promise;
  return {
    h,
    ended,
    arrived,
    received,
    close: () => closed.resolve(undefined),
    fail: () => closed.reject(new Error("disk full")),
    cut() {
      channels.sender.close();
      h.peers.at(-1)?.options.onClose("connection-failed");
    },
  };
}

for (const [name, keeps] of [
  ["ends as received with the `arrived` hook, however long the sink takes to close", true],
  ["ends as lost without it", false],
] as const) {
  test(`a connection lost while the sink closes ${name}`, async (t) => {
    const { h, arrived, received, close, cut } = await closeSink(t, { keeps });
    h.receive({ t: "host-gone" });
    cut();
    await new Promise((resolve) => setTimeout(resolve, 30));
    if (keeps) {
      assert.deepEqual(h.ends, [], "nothing is said while the file is being finished");
    }
    close();
    await until(() => h.ends.length > 0, "the end");
    await settle();
    assert.deepEqual(h.ends, [keeps ? { type: "received" } : { type: "error", problem: "left" }]);
    assert.equal(arrived.length, keeps ? 1 : 0);
    assert.deepEqual(received, [], "no RECEIPT went out");
    assert.equal(h.controller.keeping, false);
    assert.equal(h.controller.attempt?.ended, true);
  });
}

for (const [name, gone, problem] of [
  ["ends as lost", false, "lost"],
  ["says that the sender left when the server said so meanwhile", true, "left"],
] as const) {
  test(`a file that can't be finished after the connection was lost ${name}`, async (t) => {
    const { h, arrived, received, fail, cut } = await closeSink(t);
    cut();
    await new Promise((resolve) => setTimeout(resolve, 30));
    if (gone) {
      h.receive({ t: "host-gone" });
    }
    assert.deepEqual(h.ends, []);
    fail();
    await until(() => h.ends.length > 0, "the end");
    await settle();
    assert.deepEqual(h.ends, [{ type: "error", problem }]);
    assert.deepEqual([arrived, received], [[], []]);
    assert.equal(h.controller.attempt?.ended, true);
  });
}

test("a `turn` while the sink closes ends as received once it has, with no new join", async (t) => {
  const { h, arrived, received, close, cut } = await closeSink(t);
  h.receive({ t: "refused", reason: "turn" });
  cut();
  await settle();
  assert.deepEqual(h.ends, []);
  close();
  await until(() => h.ends.length > 0, "the end");
  await settle();
  assert.deepEqual(h.ends, [{ type: "received" }]);
  assert.equal(arrived.length, 1);
  assert.deepEqual(received, []);
  assert.equal(h.joins().length, 1);
});

test("a sink that closes on a live connection ends as received, and its sender hears it", async (t) => {
  const { h, arrived, received, close } = await closeSink(t);
  close();
  await until(() => h.ends.length > 0, "the end");
  assert.deepEqual(h.ends, [{ type: "received" }]);
  assert.equal(received.length, 1);
  assert.deepEqual(arrived, []);
});

test("the caller's own end isn't held back while the sink closes", async (t) => {
  const { h, arrived, close, cut } = await closeSink(t);
  h.controller.attempt?.end({ type: "stopped" });
  assert.deepEqual(h.ends, [{ type: "stopped" }]);
  cut();
  close();
  await settle();
  assert.deepEqual(h.ends, [{ type: "stopped" }]);
  assert.deepEqual(arrived, []);
});

test("a group's submission whose sender wasn't told never counts as arrived", async (t) => {
  const { ended, arrived, received, close, cut } = await closeSink(t, { target: "group" });
  cut();
  close();
  await until(() => ended.length > 0, "the end");
  await settle();
  assert.deepEqual(ended, [{ type: "error", problem: "lost" }]);
  assert.deepEqual([arrived, received], [[], []]);
});

test("a group's answer that its sender sends again calls `repeated`, not `received`", async (t) => {
  const { request, sender } = await requestAndSender();
  const listed = new Map<string, string>();
  const calls: string[] = [];
  for (const size of [100, 100, 200, 100]) {
    const before = calls.length;
    const h = harness(
      t,
      {
        request: {
          linkId: request.linkId,
          keys: request.keys,
          fields: [{ kind: "text", label: "Note" }],
          from: "",
          group: { listed, onPaired: () => {}, onEnded: () => {}, onFailed: () => {} },
        },
      },
      {
        delays: { linger: 5 },
        receive: () => ({
          offer: async () => countingSink(),
          onResume: () => {},
          onProgress: () => {},
          received: () => calls.push("received"),
          repeated: () => calls.push("repeated"),
        }),
      },
    );
    h.controller.start();
    await pairRequest(h, request.linkId, sender.jobKey);
    const sent = await sendBundle(h, {
      secret: sender.link.secret,
      size,
      request: true,
      readable: size,
      signal: AbortSignal.timeout(10_000),
    });
    assert.deepEqual(sent, { type: "receipt", match: true });
    await until(() => calls.length > before, "the answer's call");
  }
  assert.deepEqual(calls, ["received", "repeated", "received", "received"]);
});

/**
 * A link's recipient that took the offer and has part of the file when its sender leaves: the
 * server says so, and the connection drops. `serve` pairs the attempt under way with a sender that
 * offers `file` bytes and gives the first `readable`, and `run` starts it first; `refuse` starts one
 * the server refuses. Each offer the recipient is asked about gets a sink of its own in `sinks`.
 */
async function leaveMidFile(
  t: Parameters<typeof harness>[0],
  delays?: ReceiverControllerOptions["delays"],
) {
  const link = createLink("https://fidant.test");
  const size = 200_000;
  const got: number[] = [];
  const resumed: number[] = [];
  const sinks: ReturnType<typeof countingSink>[] = [];
  // The reads that never end hold their sendFile open.
  const over = new AbortController();
  t.after(() => over.abort());
  const h = harness(
    t,
    { link: { linkId: link.linkId, secret: link.secret } },
    {
      receive: () => ({
        offer: async () => {
          const sink = countingSink();
          sinks.push(sink);
          return sink;
        },
        onResume: (_offer, bytes) => resumed.push(bytes),
        onProgress: (bytes) => got.push(bytes),
        confirm: async () => true,
      }),
      ...(delays && { delays }),
    },
  );
  const serve = async (readable: number, file = size, check?: string) => {
    await openSocket(h);
    pair(h);
    void sendBundle(h, {
      secret: link.secret,
      size: file,
      request: false,
      readable,
      signal: over.signal,
      ...(check !== undefined && { check }),
    }).catch(() => {});
  };
  const run = (readable: number, file?: number, check?: string) => {
    h.controller.start();
    return serve(readable, file, check);
  };
  const refuse = async (reason: "unknown" | "used") => {
    h.controller.start();
    await openSocket(h);
    h.receive({ t: "refused", reason });
    assert.deepEqual(h.ends.at(-1), { type: "error", problem: reason });
  };
  await run(130_000);
  await until(() => (got.at(-1) ?? 0) > 0, "bytes of the file");
  h.receive({ t: "host-gone" });
  h.peers.at(-1)?.options.onClose("connection-failed");
  assert.deepEqual(h.ends, [{ type: "error", problem: "left" }]);
  await until(() => h.controller.keeping, "the kept part");
  return { h, size, got, resumed, sinks, serve, run, refuse };
}

test("a file continues where it stopped once its sender is back, after Try again came too early twice", async (t) => {
  const { h, size, got, resumed, sinks, run, refuse } = await leaveMidFile(t);
  await refuse("unknown");
  await refuse("unknown");
  assert.equal(h.controller.keeping, true);
  await run(size);
  await until(() => h.ends.length > 3, "the end");
  assert.deepEqual(h.ends.at(-1), { type: "received" });
  assert.equal(got.at(-1), size);
  assert.equal(resumed.length, 1);
  assert.ok((resumed[0] ?? 0) > 0, "not from zero");
  assert.equal(sinks.length, 1, "asked about the offer once");
});

test("a file that continues with the safety number on counts as confirmed", async (t) => {
  const { h, size, resumed, run } = await leaveMidFile(t);
  await run(150_000, size, "123 456");
  await until(() => resumed.length > 0, "the rest of the file");
  assert.equal(h.controller.attempt?.unconfirmed, false);
});

test("a kept part outlives the wait for a sender that leaves again after Try again", async (t) => {
  for (const back of [true, false]) {
    const { h, size, resumed, sinks, serve } = await leaveMidFile(t, {
      senderBack: back ? 60_000 : 1,
    });
    h.controller.start();
    await openSocket(h);
    pair(h);
    const { length } = h.sockets;
    h.receive({ t: "host-gone" });
    await until(() => (back ? h.sockets.length > length : h.ends.length > 1), "what follows");
    assert.equal(h.controller.keeping, true);
    if (!back) {
      assert.deepEqual(h.ends.at(-1), { type: "error", problem: "left" });
      h.controller.start();
    }
    await serve(size);
    await until(() => h.ends.at(-1)?.type === "received", "the end");
    assert.equal(resumed.length, 1);
    assert.equal(sinks.length, 1, "asked about the offer once");
  }
});

test("a part kept while the sender is away goes with another file, a used link and the page", async (t) => {
  await t.test("another file", async (t) => {
    const { h, size, resumed, sinks, run, refuse } = await leaveMidFile(t);
    await refuse("unknown");
    await run(0, size + 1);
    await until(() => sinks.length === 2, "the new offer");
    assert.equal(sinks[0]?.aborts, 1);
    assert.deepEqual(resumed, []);
    assert.equal(h.controller.keeping, false);
  });
  await t.test("a used link", async (t) => {
    const { h, sinks, refuse } = await leaveMidFile(t);
    await refuse("used");
    assert.equal(h.controller.keeping, false);
    assert.equal(sinks[0]?.aborts, 1);
  });
  await t.test("the page", async (t) => {
    const { h, sinks, refuse } = await leaveMidFile(t);
    await refuse("unknown");
    void h.controller.close();
    assert.equal(h.controller.keeping, false);
    assert.equal(sinks[0]?.aborts, 1);
  });
});

test("a page that keeps a part says at once that its link is busy", async (t) => {
  const { h } = await loseTakenOffer(t, countingSink());
  await until(() => h.controller.keeping, "the kept part");
  h.receive({ t: "relay", link: lastJoin(h).link, data: "signal" });
  h.controller.start();
  await openSocket(h);
  h.receive({ t: "refused", reason: "busy" });
  assert.deepEqual(h.ends.at(-1), { type: "error", problem: "busy" });
  assert.ok(h.controller.keeping, "for Try again");
});

test("the route shown stays the relay once it carried a part of the file, until the file starts over", async (t) => {
  const link = createLink("https://fidant.test");
  const size = 200_000;
  const got: number[] = [];
  // The reads that never end hold their sendFile open.
  const over = new AbortController();
  t.after(() => over.abort());
  const h = harness(
    t,
    { link: { linkId: link.linkId, secret: link.secret } },
    {
      receive: () => ({
        offer: async () => countingSink(),
        onResume: () => {},
        onProgress: (bytes) => got.push(bytes),
      }),
    },
  );
  /** A new attempt, on `path`, until bytes past `from` arrived. */
  const run = async (path: string, from: number, file = size) => {
    h.events.length = 0;
    h.controller.start();
    await openSocket(h);
    pair(h);
    void sendBundle(h, {
      secret: link.secret,
      size: file,
      request: false,
      path,
      readable: 130_000,
      signal: over.signal,
    }).catch(() => {});
    await until(() => (got.at(-1) ?? 0) > from, "bytes of the file");
  };
  const lose = async () => {
    h.peers.at(-1)?.options.onClose("connection-failed");
    await until(() => h.controller.keeping, "the kept part");
  };
  const now = (path: OpenPath | undefined) => h.peers.at(-1)?.options.onPath?.(path);
  const of = (type: "path" | "route") => h.events.flatMap((e) => (e.type === type ? [e.path] : []));

  await run("direct", 0);
  now(undefined);
  now("direct");
  assert.deepEqual(of("route"), ["direct", undefined, "direct"]);
  now("relay");
  now("direct");
  now(undefined);
  assert.deepEqual(of("route"), ["direct", undefined, "direct", "relay"]);
  assert.deepEqual(of("path").slice(-3), ["relay", "direct", undefined], "the connection's own");
  await lose();

  // The next attempt continues the part on a direct route.
  h.controller.start();
  await openSocket(h);
  h.events.length = 0;
  pair(h);
  const { sender, recipient } = channelPair();
  h.peers.at(-1)?.options.onOpen(recipient as unknown as RTCDataChannel, openInfo("direct"));
  await until(() => of("path").length > 0, "the path");
  assert.deepEqual(of("path"), ["direct"]);
  assert.deepEqual(of("route"), ["relay"]);
  sender.close();
  await lose();

  // Another file starts over.
  got.length = 0;
  await run("direct", 0, size + 1);
  assert.equal(of("route").at(-1), "direct");
});

type Taken = {
  /** The route the attempt opens on, or "unread" when it ends before that is read. */
  path: OpenPath | "unknown" | "unread";
  /** The routes it moves to after its bytes arrived. */
  moves?: (OpenPath | undefined)[];
  /** How far its sender can read the file; without it, nothing arrives. */
  to?: number;
  /** The write after its first one ends once a later attempt runs, or never. */
  stuck?: "late" | "never";
  /** It arrives whole, with another checksum than its sender's. */
  damaged?: boolean;
  /** Another file than the one before, so it starts over. */
  over?: true;
  /** The recipient hasn't answered the offer when it ends. */
  asked?: boolean;
  /** Its sender offers nothing before it ends. */
  silent?: boolean;
};

const NEVER = new Promise<never>(() => {});

for (const [name, expected, attempts] of [
  ["direct", true, []],
  ["direct on the part it continues", true, [{ path: "direct", to: 70_000 }]],
  ["direct over a public address before it", true, [{ path: "stun", to: 70_000 }]],
  ["the relay for the part it continues", false, [{ path: "relay", to: 70_000 }]],
  ["the relay before it started over", false, [{ path: "relay", to: 70_000 }, { over: true }]],
  [
    "the relay for a moment before it started over",
    false,
    [{ path: "direct", to: 70_000, moves: ["relay", "direct"] }, { over: true }],
  ],
  ["unknown for the part it continues", false, [{ path: "unknown", to: 70_000 }]],
  ["unknown before it started over", false, [{ path: "unknown", to: 70_000 }, { over: true }]],
  [
    "unknown for a moment on the part it continues",
    false,
    [{ path: "direct", to: 70_000, moves: [undefined, "direct"] }],
  ],
  ["unread for the part it continues", false, [{ path: "unread", to: 70_000 }]],
  ["unread before it started over", false, [{ path: "unread", to: 70_000 }, { over: true }]],
  [
    "the relay for a whole copy that arrived damaged",
    false,
    [{ path: "relay", to: 200_000, damaged: true }, { over: true }],
  ],
  ...(["relay", "unknown", "unread"] as const).flatMap((path) =>
    (["late", "never"] as const).map((stuck) => [
      `${path} for an attempt whose last write ends ${stuck}`,
      false,
      [{ path, to: 150_000, stuck }, { over: true }],
    ]),
  ),
  [
    "direct for an attempt whose last write never ends",
    true,
    [{ path: "direct", to: 150_000, stuck: "never" }, { over: true }],
  ],
  ["the relay for an attempt that carried nothing", true, [{ path: "relay" }]],
  ["unread for an attempt that carried nothing", true, [{ path: "unread" }, { over: true }]],
  [
    "unread for an attempt that added nothing to a direct part",
    true,
    [{ path: "direct", to: 70_000 }, { path: "unread" }],
  ],
  [
    "unread for an attempt that got no offer",
    true,
    [
      { path: "direct", to: 70_000 },
      { path: "unread", silent: true },
    ],
  ],
  [
    "the relay for an attempt that got no offer",
    true,
    [
      { path: "direct", to: 70_000 },
      { path: "relay", silent: true },
    ],
  ],
  ["unread for an offer nobody answered", true, [{ path: "unread", asked: true }]],
  ["the relay for an offer nobody answered", true, [{ path: "relay", asked: true }]],
] as [string, boolean, (Taken | { over: true })[]][]) {
  test(`a file came straight (${expected}): ${name}`, async (t) => {
    const link = createLink("https://fidant.test");
    let got = 0;
    let taken = 0;
    let asks = false;
    let sink = countingSink();
    let release = () => {};
    const over = new AbortController();
    t.after(() => over.abort());
    const h = harness(
      t,
      { link: { linkId: link.linkId, secret: link.secret } },
      {
        receive: () => ({
          offer: () => {
            taken++;
            return asks ? NEVER : Promise.resolve(sink);
          },
          onResume: () => taken++,
          onProgress: (bytes) => {
            got = bytes;
          },
        }),
      },
    );
    let size = 200_000;
    const run = async (attempt: Taken) => {
      const { path, to = 0, asked = false, silent = false, stuck, damaged = false } = attempt;
      const before = { got, taken, ends: h.ends.length };
      asks = asked;
      sink = countingSink();
      let writes = 0;
      if (stuck) {
        sink.write = () =>
          ++writes === 1
            ? Promise.resolve()
            : new Promise((resolve) => {
                release = stuck === "late" ? resolve : release;
              });
      }
      h.events.length = 0;
      h.controller.start();
      await openSocket(h);
      pair(h);
      const way =
        path === "unread" ? NEVER : path === "unknown" ? Promise.resolve(undefined) : path;
      if (silent) {
        const { recipient } = channelPair();
        h.peers
          .at(-1)
          ?.options.onOpen(recipient as unknown as RTCDataChannel, openInfo(way as string));
        await settle();
        return;
      }
      void sendBundle(h, {
        secret: link.secret,
        size,
        request: false,
        path: way,
        readable: to,
        damaged,
        signal: over.signal,
      }).catch(() => {});
      await until(() => taken > before.taken, "the offer");
      if (to > 0) {
        await until(() => got > before.got, "bytes of the file");
      }
      if (stuck) {
        await until(() => writes > 1, "the write that doesn't end");
      }
      if (damaged) {
        await until(() => h.ends.length > before.ends, "the damaged copy's end");
      }
      await settle();
    };
    for (const attempt of attempts) {
      if (!("path" in attempt)) {
        size++;
        got = 0;
        continue;
      }
      await run(attempt);
      for (const path of attempt.moves ?? []) {
        h.peers.at(-1)?.options.onPath?.(path);
      }
      h.peers.at(-1)?.options.onClose("connection-failed");
      if (!attempt.asked && !attempt.stuck && !attempt.damaged) {
        await until(() => h.controller.keeping, "the kept part");
      }
      await settle();
    }
    await run({ path: "direct", to: 140_000 });
    release();
    await settle();
    const routes = h.events.flatMap((e) => (e.type === "route" ? [e] : []));
    assert.equal(routes.at(-1)?.straight, expected);
    assert.ok(routes.every((r) => !r.straight || r.path === "direct"));
    for (const path of [undefined, "relay"] as const) {
      h.peers.at(-1)?.options.onPath?.(path);
      h.peers.at(-1)?.options.onPath?.("direct");
      const now = h.events.flatMap((e) => (e.type === "route" ? [e.straight] : []));
      assert.equal(now.at(-1), false, `then ${path}`);
    }
  });
}

test("a relayed attempt that carried no bytes leaves the next one its own route", async (t) => {
  const { h, secret, resumed } = await loseTakenOffer(t, countingSink(), undefined, "relay");
  await until(() => h.controller.keeping, "the kept part");
  const routes = () => h.events.flatMap((e) => (e.type === "route" ? [e.path] : []));
  assert.equal(routes().at(-1), "relay");
  h.controller.start();
  await openSocket(h);
  pair(h);
  void sendBundle(h, { secret, size: 100, request: false }).catch(() => {});
  await until(() => resumed.length > 0, "the resume");
  assert.deepEqual(resumed, [0]);
  assert.equal(routes().at(-1), "direct");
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

test("an end from `offer` declines the offer and ends the attempt so", async (t) => {
  const link = createLink("https://fidant.test");
  const h = harness(
    t,
    { link: { linkId: link.linkId, secret: link.secret } },
    {
      receive: () => ({
        offer: async () => ({ type: "failed", reason: "too-big" }) as const,
        onResume: () => {},
        onProgress: () => {},
      }),
    },
  );
  h.controller.start();
  await openSocket(h);
  pair(h);
  const result = await sendBundle(h, { secret: link.secret, size: 100, request: false });
  assert.deepEqual(result, { type: "declined" }, "the sender sees DECLINE");
  await until(() => h.ends.length > 0, "the end");
  assert.deepEqual(h.ends, [{ type: "failed", reason: "too-big" }]);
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

test("`delays` overrides the waits, and `rtc` reaches each peer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const rtc = class {} as unknown as typeof RTCPeerConnection;
  const given: unknown[] = [];
  const { h } = await sendLink(t, {
    delays: { connect: 100 },
    rtc,
    createPeer: ((options) => {
      given.push(options.rtc);
      const socket = h.socket();
      return socket.seams.createPeer({ ...options, rtc: socket.seams.rtc });
    }) satisfies ReceiverControllerOptions["createPeer"],
  });
  pair(h);
  assert.deepEqual(given, [rtc]);
  t.mock.timers.tick(99);
  assert.deepEqual(h.ends, []);
  t.mock.timers.tick(1);
  assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);
});

test("`join` is said once per attempt, at its first join, and `paired` when the peer is made", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { h } = await sendLink(t);
  h.receive({ t: "refused", reason: "starting" });
  t.mock.timers.tick(1000);
  assert.equal(h.joins().length, 2);
  pair(h);
  const said = h.events.filter((e) => e.type === "join" || e.type === "paired");
  assert.deepEqual(said, [{ type: "join" }, { type: "paired" }]);
  h.socket().drop();
  await settle();
  h.controller.start();
  await openSocket(h);
  assert.equal(h.events.filter((e) => e.type === "join").length, 2, "one more for the new attempt");
});

test("a linger promise closes the peer before delays.linger", async (t) => {
  const { h } = await sendLink(t);
  pair(h);
  h.peers[0]?.options.onOpen(silentChannel(), openInfo());
  let closeChannel: () => void = () => {};
  h.opened[0]?.end(
    { type: "received" },
    new Promise((resolve) => {
      closeChannel = resolve;
    }),
  );
  const fake = h.socket().peers[0];
  await settle();
  assert.equal(fake?.closed, false, "the peer lingers");
  closeChannel();
  await settle();
  assert.equal(fake?.closed, true);
});

test("a page's peer lingers after DECLINE only until the sender closes the channel", async (t) => {
  const link = createLink("https://fidant.test");
  const h = harness(
    t,
    { link: { linkId: link.linkId, secret: link.secret } },
    { receive: () => ({ offer: async () => undefined, onResume() {}, onProgress() {} }) },
  );
  h.controller.start();
  await openSocket(h);
  pair(h);
  const channels = channelPair();
  const sent = sendBundle(h, { secret: link.secret, size: 1, request: false }, channels);
  assert.deepEqual(await sent, { type: "declined" });
  await until(() => h.ends.length > 0, "the decline");
  const fake = h.socket().peers[0];
  assert.equal(fake?.closed, false, "the peer lingers");
  channels.sender.close();
  await settle();
  assert.equal(fake?.closed, true);
});

test("close() resolves once the lingering peer and the socket closed, each socket close capped by closeWait", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { h } = await sendLink(t, { delays: { linger: 300, closeWait: 50 } });
  const letGo = h.socket().holdClose();
  pair(h);
  h.peers[0]?.options.onOpen(silentChannel(), openInfo());
  h.opened[0]?.end({ type: "received" }, true);
  let done = false;
  void h.controller.close().then(() => {
    done = true;
  });
  // The socket's close never answers: the cap ends its wait.
  t.mock.timers.tick(50);
  await settle();
  assert.equal(done, false, "the peer still lingers");
  t.mock.timers.tick(250);
  await settle();
  assert.equal(h.socket().peers[0]?.closed, true);
  assert.equal(done, true);
  letGo();
});

test("close() waits for a group's hold, and each attempt closes its socket exactly once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const sender = await joinRequest(parsed);
  const h = harness(t, {
    request: {
      linkId: request.linkId,
      keys: request.keys,
      fields: [{ kind: "text", label: "Note" }],
      from: "",
      group: { listed: new Map(), onPaired: () => {}, onEnded: () => {}, onFailed: () => {} },
    },
  });
  h.controller.start();
  await openSocket(h);
  pair(h);
  h.receive({ t: "relay", link: request.linkId, data: sender.jobKey });
  await until(() => h.peers.length > 0, "the group's pairing");
  h.peers[0]?.options.onOpen(silentChannel(), openInfo());
  h.opened[0]?.end({ type: "received" }, true);
  let done = false;
  void h.controller.close().then(() => {
    done = true;
  });
  await settle();
  assert.equal(done, false, "the socket holds the link");
  h.receive({ t: "host-gone" });
  // The peer's linger, and every later reason to close, close nothing twice.
  t.mock.timers.tick(5000);
  h.socket().drop();
  h.controller.closeNow(false);
  await settle();
  assert.equal(done, true);
  assert.equal(h.socket().closes(), 1);
});

// What the CLI's recipient runs (FID-905): no capability, no certificate and no session.
const CLI = { capabilities: [], certificate: undefined, session: undefined } as const;

async function cliLink(t: Parameters<typeof harness>[0]) {
  const link = createLink("https://fidant.test");
  const h = harness(t, { link: { linkId: link.linkId, secret: link.secret } }, CLI);
  h.controller.start();
  return { h, linkId: link.linkId };
}

test("without a certificate a link joins at the socket's open and pairs once its key is derived at `joined`", async (t) => {
  const { h, linkId } = await cliLink(t);
  h.socket().open();
  // Synchronously, with no key derived yet.
  assert.deepEqual(h.socket().sent, [{ t: "join", link: linkId, attempt: lastJoin(h).attempt }]);
  pair(h);
  h.receive({ t: "relay", link: linkId, data: "first" });
  h.receive({ t: "relay", link: linkId, data: "second" });
  assert.equal(h.peers.length, 0, "no peer before the key is derived");
  await until(() => h.relays.length === 2, "the queued relays");
  assert.equal(h.peers.length, 1);
  assert.equal(h.peers[0]?.options.certificate, undefined, "the peer makes its own certificate");
  assert.deepEqual(h.relays, ["first", "second"]);
});

test("a request without a certificate parks its join at the socket's open", async (t) => {
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const sender = await joinRequest(parsed);
  const h = harness(
    t,
    {
      request: {
        ...oneToOne(request),
      },
    },
    CLI,
  );
  h.controller.start();
  h.socket().open();
  assert.deepEqual(h.joins(), [
    { t: "join", link: request.linkId, attempt: lastJoin(h).attempt, wait: true },
  ]);
  pair(h);
  h.receive({ t: "relay", link: request.linkId, data: sender.jobKey });
  await until(() => h.peers.length > 0, "the pairing");
  assert.equal(h.peers[0]?.options.certificate, undefined);
});

test("without restarts a stall joins no more and a resume token is neither kept nor sent", async (t) => {
  const { h, linkId } = await cliLink(t);
  h.socket().open();
  pair(h);
  await until(() => h.peers.length > 0, "the peer");
  const peer = h.peers[0]?.options;
  assert.equal(peer?.onStalled?.(), false, "no join goes now or later");
  peer?.onOpen(silentChannel(), openInfo());
  const { attempt } = lastJoin(h);
  h.receive({ t: "resume", link: linkId, attempt, token: "RRRRRRRRRRRRRRRRRRRRRA" });
  h.socket().drop();
  h.socket().open();
  assert.equal(h.joins().length, 1);
  assert.ok(!h.socket().sent.some((m) => m.t === "resume"), "no resume");
});

test("without restarts the relay is used from the start exactly when `joined` says turn", async (t) => {
  const { h } = await cliLink(t);
  h.socket().open();
  pair(h, true);
  await until(() => h.peers.length > 0, "the peer");
  assert.equal(h.peers[0]?.options.relayFromStart, true, "no grant needed");

  const other = await cliLink(t);
  other.h.socket().open();
  pair(other.h, false);
  await until(() => other.h.peers.length > 0, "the peer");
  assert.equal(other.h.peers[0]?.options.relayFromStart, false);
});

test("each attempt's client takes only the relays the pages name", async (t) => {
  const given: unknown[] = [];
  const relayUrls = ["turn:relay.test:3478"];
  const h = harness(
    t,
    { link: createLink("https://fidant.test") },
    {
      relayUrls,
      connect: (options) => {
        given.push(options.relayUrls);
        return fakes().seams.connect(options);
      },
    },
  );
  h.controller.start();
  await until(() => given.length > 0, "the client");
  assert.deepEqual(given, [relayUrls]);
});

test("without restarts a turn before the channel opens starts a new attempt, and one after is a loss", async (t) => {
  const { h } = await cliLink(t);
  h.socket().open();
  pair(h);
  await until(() => h.peers.length > 0, "the peer");
  h.receive({ t: "refused", reason: "turn" });
  assert.equal(h.sockets.length, 2, "a new attempt");
  h.socket().open();
  pair(h, true);
  await until(() => h.peers.length > 1, "the second peer");
  h.peers[1]?.options.onOpen(silentChannel(), openInfo());
  const opened = h.opened.at(-1);
  h.receive({ t: "refused", reason: "turn" });
  assert.equal(h.sockets.length, 2, "no new attempt");
  assert.equal(
    (opened as { rejoining?: boolean } | undefined)?.rejoining,
    undefined,
    "not joining again",
  );
  assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);
});

test("without email an emailed link's mark is ignored", async (t) => {
  const link = createLink("https://fidant.test");
  const mark = "MMMMMMMMMMMMMMMMMMMMMA";
  const h = harness(t, { link: { linkId: link.linkId, secret: link.secret, mark } }, CLI);
  h.controller.start();
  h.socket().open();
  h.controller.sendCode();
  h.controller.code("123456");
  assert.deepEqual(h.socket().sent, [
    { t: "join", link: link.linkId, attempt: lastJoin(h).attempt },
  ]);
});

// afterLoss "continue", as the CLI runs it (0131, 0133, 0146): `state` is the caller's accept.
type CallerState = { accepted: boolean };

function carrying(state: CallerState, delays: ReceiverControllerOptions["delays"] = {}) {
  return {
    ...CLI,
    afterLoss: "continue" as const,
    accepted: () => state.accepted,
    delays,
  };
}

async function carryLink(
  t: Parameters<typeof harness>[0],
  state: CallerState,
  overrides: Partial<ReceiverControllerOptions> = {},
) {
  const link = createLink("https://fidant.test");
  const h = harness(
    t,
    { link: { linkId: link.linkId, secret: link.secret } },
    { ...carrying(state), ...overrides },
  );
  h.controller.start();
  h.socket().open();
  return { h, linkId: link.linkId, secret: link.secret };
}

/** Pairs the latest join and waits for its peer, which the link's key derivation makes. */
async function peerUp(h: Harness, turn = false) {
  return (await pairLink(h, turn)).options;
}

/** Pairs the latest join and opens its channel. */
async function channelUp(h: Harness) {
  const peer = await peerUp(h);
  peer.onOpen(silentChannel(), openInfo());
  return { peer, attempt: h.opened.at(-1) as ReceiverAttempt };
}

const lostPeer = (peer: FakePeer) => peer.onClose("connection-failed");

test("continue: before the accept a connection that opened joins again at most 4 times in a row", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { h } = await carryLink(t, { accepted: false });
  for (let drop = 1; drop <= 4; drop++) {
    lostPeer((await channelUp(h)).peer);
    // The wait for a `host-gone` that would say the sender left.
    t.mock.timers.tick(1000);
    assert.equal(h.sockets.length, drop + 1, "a new attempt");
    h.socket().open();
  }
  assert.ok(
    h.joins().every((j) => j.wait === undefined),
    "plain joins before the accept",
  );
  lostPeer((await channelUp(h)).peer);
  t.mock.timers.tick(1000);
  assert.equal(h.sockets.length, 5);
  assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);
  assert.equal(h.events.filter((e) => e.type === "dropped").length, 0, "no file was under way");
});

for (const carried of [false, true]) {
  const start = (t: Parameters<typeof harness>[0]) =>
    carried ? carryLink(t, { accepted: false }) : sendLink(t);
  const label = carried ? ", with continue" : "";

  test(`a sender that gives up before any of its signals opened ends a send link's attempt as unreadable${label}`, async (t) => {
    const { h, linkId } = await start(t);
    const { peer } = await pairLink(h);
    // The refusal can come while the signal before it is still being read.
    let read = () => {};
    peer.handleRelay = () =>
      new Promise((resolve) => {
        read = resolve;
      });
    h.receive({ t: "relay", link: linkId, data: "signal" });
    h.receive({ t: "refused", reason: "drop" });
    await settle();
    assert.deepEqual(h.ends, []);
    Object.assign(peer, { unread: true });
    read();
    await settle();
    assert.deepEqual(h.ends, [{ type: "error", problem: "unreadable" }]);
    assert.equal(h.sockets.length, 1);
  });

  test(`a sender whose signals don't open and that never gives up ends the attempt in time${label}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { h, linkId } = await start(t);
    const { peer } = await pairLink(h);
    Object.assign(peer, { unread: true });
    for (let i = 0; i < 3; i++) {
      t.mock.timers.tick(10_000 - 1);
      h.receive({ t: "relay", link: linkId, data: "signal" });
    }
    assert.deepEqual(h.ends, []);
    t.mock.timers.tick(5000);
    assert.deepEqual(h.ends, [{ type: "error", problem: carried ? "connect" : "lost" }]);
  });
}

test("a sender that gives up unread is a lost connection once the link's key has worked, and on a request", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { h, linkId } = await carryLink(t, { accepted: false });
  const first = await pairLink(h);
  Object.assign(first.peer, { answered: true });
  first.options.onOpen(silentChannel(), openInfo());
  lostPeer(first.options);
  t.mock.timers.tick(1000);
  h.socket().open();
  Object.assign((await pairLink(h)).peer, { unread: true });
  h.receive({ t: "relay", link: linkId, data: "signal" });
  h.receive({ t: "refused", reason: "drop" });
  await settle();
  assert.equal(h.sockets.length, 3, "a new attempt");
  assert.deepEqual(h.ends, []);

  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const { jobKey } = await joinRequest(parsed);
  const r = harness(t, { request: oneToOne(request) });
  r.controller.start();
  await openSocket(r);
  pair(r);
  r.receive({ t: "relay", link: request.linkId, data: jobKey });
  await until(() => r.peers.length > 0, "the pairing");
  Object.assign(r.peers[0]?.peer ?? {}, { unread: true });
  r.receive({ t: "relay", link: request.linkId, data: "signal" });
  r.receive({ t: "refused", reason: "drop" });
  await settle();
  assert.deepEqual(r.ends, [{ type: "error", problem: "lost" }]);
});

test("continue: a link's first connection that never opened ends as connect, a request's as lost", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { h } = await carryLink(t, { accepted: false });
  lostPeer(await peerUp(h));
  t.mock.timers.tick(1000);
  assert.deepEqual(h.ends, [{ type: "error", problem: "connect" }]);
  assert.equal(h.sockets.length, 1);

  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const sender = await joinRequest(parsed);
  const r = harness(
    t,
    {
      request: {
        ...oneToOne(request),
      },
    },
    carrying({ accepted: false }),
  );
  r.controller.start();
  r.socket().open();
  pair(r);
  r.receive({ t: "relay", link: request.linkId, data: sender.jobKey });
  await until(() => r.peers.length > 0, "the pairing");
  r.receive({ t: "refused", reason: "drop" });
  assert.deepEqual(r.ends, [{ type: "error", problem: "lost" }]);
  assert.equal(r.sockets.length, 1);
});

test("continue: after the accept a drop waits for the kept part, then joins again with wait until giveUp", async (t) => {
  const state = { accepted: false };
  const sink = countingSink();
  const { h, linkId, secret } = await carryLink(t, state, {
    receive: () => ({
      // The caller's accept, as the CLI's claim says it.
      offer: async () => {
        state.accepted = true;
        return sink;
      },
      onResume: () => {},
      onProgress: () => {},
    }),
  });
  const peer = await peerUp(h);
  const attempt = h.controller.attempt as ReceiverAttempt;
  // The bundle's bytes can't be read, so the sender fails right after ACCEPT, which the part follows.
  await sendBundle(h, { secret, size: 100, request: false }).catch(() => {});
  assert.equal(state.accepted, true);
  // The attempt's connect and steady timers are real, armed before the mock, and the mock's
  // clearTimeout ignores them: clear with the real one too, or a leaked timer holds the process open.
  const realClear = clearTimeout;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const mockedClear = clearTimeout;
  t.mock.method(globalThis, "clearTimeout", (id: Parameters<typeof clearTimeout>[0]) => {
    realClear(id);
    mockedClear(id);
  });
  lostPeer(peer);
  // receiveFile still holds the part: only its rejection, through dropped(), starts the next attempt.
  assert.equal(attempt.signal.aborted, true);
  assert.equal(h.sockets.length, 1);
  await until(() => h.controller.keeping, "the kept part");
  assert.equal(h.sockets.length, 2, "at once after an open channel");
  assert.deepEqual(
    h.events.filter((e) => e.type === "dropped"),
    [{ type: "dropped" }],
  );
  h.socket().open();
  assert.deepEqual(lastJoin(h), {
    t: "join",
    link: linkId,
    attempt: lastJoin(h).attempt,
    wait: true,
  });

  // One that never opens is followed after the busy pause, and says no second `dropped`.
  h.receive({ t: "host-gone" });
  assert.equal(h.sockets.length, 2);
  t.mock.timers.tick(5000);
  assert.equal(h.sockets.length, 3);
  h.socket().open();
  h.receive({ t: "refused", reason: "busy" });
  t.mock.timers.tick(5000);
  assert.equal(h.sockets.length, 4, "busy from a sender that holds the old connection");
  assert.equal(h.events.filter((e) => e.type === "dropped").length, 1);

  // New bytes stop the limit; the next drop starts a full one.
  const latest = h.controller.attempt as ReceiverAttempt;
  assert.equal(latest.progressed(), true);
  assert.equal(latest.progressed(), false);
  h.socket().open();
  lostPeer(await peerUp(h));
  t.mock.timers.tick(5000);
  assert.equal(h.events.filter((e) => e.type === "dropped").length, 2);
  t.mock.timers.tick(120_000);
  assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);
  const sockets = h.sockets.length;
  t.mock.timers.tick(10_000);
  assert.equal(h.sockets.length, sockets, "no attempt after the limit");
});

test("continue: a link's refusals end the run, but busy after a drop joins again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const fresh = await carryLink(t, { accepted: false });
  fresh.h.receive({ t: "refused", reason: "busy" });
  assert.deepEqual(fresh.h.ends, [{ type: "error", problem: "busy" }]);

  const state = { accepted: false };
  const { h, linkId } = await carryLink(t, state);
  lostPeer((await channelUp(h)).peer);
  t.mock.timers.tick(1000);
  h.socket().open();
  h.receive({ t: "refused", reason: "busy" });
  t.mock.timers.tick(5000);
  assert.equal(h.sockets.length, 3);
  h.socket().open();
  // After the sender's first signal a refusal is a lost connection.
  await peerUp(h);
  h.receive({ t: "relay", link: linkId, data: "signal" });
  h.receive({ t: "refused", reason: "used" });
  assert.equal(h.sockets.length, 4);
  h.socket().open();
  state.accepted = true;
  h.receive({ t: "refused", reason: "unknown" });
  assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);
});

test("continue: a request's busy after a drop parks the same attempt again, and a fresh one's ends as server", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const sender = await joinRequest(parsed);
  const target = {
    request: {
      ...oneToOne(request),
    },
  };
  const fresh = harness(t, target, carrying({ accepted: false }));
  fresh.controller.start();
  fresh.socket().open();
  pair(fresh);
  fresh.receive({ t: "refused", reason: "busy" });
  assert.deepEqual(fresh.ends, [{ type: "error", problem: "server" }]);

  const h = harness(t, target, carrying({ accepted: false }));
  h.controller.start();
  h.socket().open();
  pair(h);
  h.receive({ t: "relay", link: request.linkId, data: sender.jobKey });
  await until(() => h.peers.length > 0, "the pairing");
  h.peers[0]?.options.onOpen(silentChannel(), openInfo());
  lostPeer(h.peers[0]?.options as FakePeer);
  t.mock.timers.tick(1000);
  h.socket().open();
  const { attempt } = lastJoin(h);
  pair(h);
  h.receive({ t: "refused", reason: "busy" });
  t.mock.timers.tick(30_000);
  assert.equal(h.sockets.length, 2, "the same attempt, and no connect timeout");
  assert.deepEqual(
    h.socket().sent.filter((m) => m.t === "join"),
    [
      { t: "join", link: request.linkId, attempt, wait: true },
      { t: "join", link: request.linkId, attempt, wait: true },
    ],
  );
  assert.deepEqual(h.ends, []);
});

test("continue: a group's paired run ends as lost where the page parks or asks", async (t) => {
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const sender = await joinRequest(parsed);
  const h = harness(
    t,
    {
      request: {
        linkId: request.linkId,
        keys: request.keys,
        fields: [{ kind: "text", label: "Note" }],
        from: "",
        group: { listed: new Map(), onPaired: () => {}, onEnded: () => {}, onFailed: () => {} },
      },
    },
    carrying({ accepted: false }),
  );
  h.controller.start();
  h.socket().open();
  pair(h);
  h.receive({ t: "relay", link: request.linkId, data: sender.jobKey });
  await until(() => h.peers.length > 0, "the pairing");
  h.receive({ t: "host-gone" });
  assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);
  assert.equal(h.sockets.length, 1);
});

for (const group of [false, true]) {
  test(`continue: a dropped socket that ends ${group ? "a group's" : "a one-person"} run needs no server`, async (t) => {
    const { request, sender } = await requestAndSender();
    const own = {
      ...oneToOne(request),
      group: { listed: new Map(), onPaired: () => {}, onEnded: () => {}, onFailed: () => {} },
    };
    const h = harness(
      t,
      { request: group ? own : oneToOne(request) },
      carrying({ accepted: false }),
    );
    h.controller.start();
    await pairRequest(h, request.linkId, sender.jobKey);
    h.socket().drop();
    assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);
    assert.deepEqual(retriesOf(h), [false]);
  });
}

test("continue: a paired group that joins again after `turn` needs a server it can't reach", async (t) => {
  const { request, sender } = await requestAndSender();
  const group = {
    listed: new Map<string, string>(),
    onPaired: () => {},
    onEnded: () => {},
    onFailed: () => {},
  };
  const h = harness(t, { request: { ...oneToOne(request), group } }, carrying({ accepted: false }));
  h.controller.start();
  await pairRequest(h, request.linkId, sender.jobKey);
  h.receive({ t: "refused", reason: "turn" });
  assert.equal(h.sockets.length, 2);
  h.socket().drop();
  assert.deepEqual(retriesOf(h), [true]);
  assert.deepEqual(h.ends, []);
});

test("continue: a dropped socket needs the server while the run goes on after its first drop", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { request, sender } = await requestAndSender();
  const h = harness(t, { request: oneToOne(request) }, carrying({ accepted: false }));
  h.controller.start();
  for (let answered = 1; answered <= 5; answered++) {
    const peer = await pairRequest(h, request.linkId, sender.jobKey);
    if (answered === 1) {
      peer.onOpen(silentChannel(), openInfo());
      lostPeer(peer);
      t.mock.timers.tick(1000);
    } else {
      h.socket().drop();
    }
  }
  // The fifth answered connection is the last (0157).
  assert.deepEqual(retriesOf(h), [true, true, true, false]);
  assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);
});

test("continue: an attempt joins on its socket's first open only, and a new attempt skips the message that began it", async (t) => {
  const link = createLink("https://fidant.test");
  // One client for every attempt, which hands each message to every attempt's handler.
  const shared = fakes();
  const h = harness(
    t,
    { link: { linkId: link.linkId, secret: link.secret } },
    {
      ...carrying({ accepted: false }),
      connect: () =>
        shared.seams.connect({ url: "wss://fidant.test/signal", relayUrls: undefined }),
    },
  );
  const joins = () => shared.sent.filter((m) => m.t === "join");
  h.controller.start();
  shared.open();
  shared.open();
  assert.equal(joins().length, 1);
  // Starts one new attempt, which would otherwise take this `turn` as its own and start another.
  shared.receive({ t: "refused", reason: "turn" });
  shared.open();
  assert.equal(joins().length, 2);
  assert.notEqual(joins()[0]?.attempt, joins()[1]?.attempt);
  assert.deepEqual(h.ends, []);
});

test("continue: a group's delivered run holds no socket that already dropped for good", async (t) => {
  const request = await createRequest("https://fidant.test");
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const sender = await joinRequest(parsed);
  const h = harness(
    t,
    {
      request: {
        linkId: request.linkId,
        keys: request.keys,
        fields: [{ kind: "text", label: "Note" }],
        from: "",
        group: { listed: new Map(), onPaired: () => {}, onEnded: () => {}, onFailed: () => {} },
      },
    },
    carrying({ accepted: false }),
  );
  h.controller.start();
  h.socket().open();
  pair(h);
  h.receive({ t: "relay", link: request.linkId, data: sender.jobKey });
  await until(() => h.peers.length > 0, "the pairing");
  h.peers[0]?.options.onOpen(silentChannel(), openInfo());
  // Once the channel is open the transfer goes on without the server.
  h.socket().drop();
  (h.opened[0] as ReceiverAttempt).end({ type: "received" });
  const closed = h.controller.close().then(() => "closed");
  // The hold would wait delays.linger, 5 s, for a socket that can't say the sender let go.
  assert.equal(await Promise.race([closed, settle().then(() => "held")]), "closed");
  assert.deepEqual(h.ends, [{ type: "received" }]);
});

test("continue: a connection whose safety number we answered isn't followed by another after the accept", async (t) => {
  const state = { accepted: false };
  const { h } = await carryLink(t, state);
  const { peer } = await channelUp(h);
  Object.assign(h.peers[0]?.peer ?? {}, { answered: true, check: true });
  state.accepted = true;
  lostPeer(peer);
  assert.deepEqual(h.ends, [{ type: "error", problem: "lost" }]);
  assert.equal(h.sockets.length, 1);
});

test("continue: a link's run waits 15 s for a sender whose socket dropped before the accept", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const back of [true, false]) {
    const { h } = await carryLink(t, { accepted: false });
    await channelUp(h);
    h.receive({ t: "host-gone" });
    await until(() => h.sockets.length > 1, "the new attempt");
    h.socket().open();
    assert.equal(lastJoin(h).wait, true);
    t.mock.timers.tick(14_999);
    if (back) {
      await channelUp(h);
      t.mock.timers.tick(60_000);
      assert.deepEqual(h.ends, []);
      continue;
    }
    assert.deepEqual(h.ends, []);
    t.mock.timers.tick(1);
    assert.deepEqual(h.ends, [{ type: "error", problem: "left" }]);
  }
});

test("continue: a link's busy or unknown join is sent again once it had a sender", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { h } = await carryLink(t, { accepted: false });
  await peerUp(h);
  h.receive({ t: "host-gone" });
  h.socket().open();
  h.receive({ t: "refused", reason: "busy" });
  t.mock.timers.tick(5000);
  assert.equal(h.sockets.length, 3);
  h.socket().open();
  await peerUp(h);
  h.receive({ t: "refused", reason: "busy" });
  t.mock.timers.tick(5000);
  assert.equal(h.sockets.length, 4);
  h.socket().open();
  assert.equal(lastJoin(h).wait, undefined);
  h.receive({ t: "refused", reason: "unknown" });
  assert.equal(lastJoin(h).wait, true);
  assert.deepEqual(h.ends, []);
  t.mock.timers.tick(15_000);
  assert.deepEqual(h.ends, [{ type: "error", problem: "left" }]);
});

test("in `continue` mode the connect timeout starts at `joined`, not while the socket never opens", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const link = createLink("https://fidant.test");
  const state = { accepted: false };
  const h = harness(t, { link: { linkId: link.linkId, secret: link.secret } }, carrying(state));
  h.controller.start();
  t.mock.timers.tick(120_000);
  assert.deepEqual(h.ends, [], "an unreachable server ends nothing here: the caller's limit does");
  h.socket().open();
  await until(() => h.joins().length > 0, "the join");
  t.mock.timers.tick(120_000);
  assert.deepEqual(h.ends, [], "no timeout before `joined` either");
  pair(h);
  t.mock.timers.tick(29_999);
  assert.deepEqual(h.ends, []);
  t.mock.timers.tick(1);
  assert.deepEqual(h.ends, [{ type: "error", problem: "server" }]);
});
