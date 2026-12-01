import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { ClientMessage, IceServer, ServerMessage } from "@fidant/protocol";
import { decodeInit, decodeMeta, FrameReader, SenderKind } from "@fidant/transfer/frames";
import { deriveFileKey } from "@fidant/transfer/keys";
import type { Peer, PeerOptions } from "@fidant/transfer/peer";
import type { SignalingClient } from "@fidant/transfer/signaling-client";
import { createSender, type Sender } from "./sender.ts";

const SERVERS: IceServer[] = [
  { urls: ["stun:turn.example:3478"] },
  { urls: ["turn:turn.example:3478?transport=udp"], username: "u", credential: "c" },
];

const hasTurn = (servers: readonly RTCIceServer[] | undefined) =>
  (servers ?? []).some((server) =>
    [server.urls].flat().some((url) => url.startsWith("turn:") || url.startsWith("turns:")),
  );

/** Records the configuration each peer connection was made with. */
function fakeRtc(configs: RTCConfiguration[]): typeof RTCPeerConnection {
  class FakeRTC {
    constructor(config: RTCConfiguration = {}) {
      configs.push(config);
    }
  }
  return Object.assign(FakeRTC, {
    generateCertificate: async () => ({}) as RTCCertificate,
  }) as unknown as typeof RTCPeerConnection;
}

type Harness = {
  sender: Sender;
  sent: ClientMessage[];
  peers: (PeerOptions & { closed: boolean })[];
  configs: RTCConfiguration[];
  receive(message: ServerMessage): void;
  open(): void;
  /** What a server with 0036 would answer: `turn` for the link from the last `host`. */
  join(linkId: string, attempt: string): Promise<PeerOptions & { closed: boolean }>;
};

let dir = "";
let harness: Harness | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fidant-sender-"));
  await writeFile(join(dir, "file.txt"), "hello");
});

afterEach(async () => {
  harness?.sender.close();
  harness = undefined;
  await rm(dir, { recursive: true, force: true });
});

async function start(
  relay: boolean,
  setupTimeoutMs?: number,
  rehostAfterMs?: number,
  from?: string,
): Promise<Harness> {
  const sent: ClientMessage[] = [];
  const peers: Harness["peers"] = [];
  // Wakes a join waiting for its peer, which comes after the signal key's WebCrypto derivation.
  let peerMade: (() => void) | undefined;
  const configs: RTCConfiguration[] = [];
  const listeners: ((message: ServerMessage) => void)[] = [];
  const opens: (() => void)[] = [];
  const client: SignalingClient = {
    send(message) {
      sent.push(message);
      return true;
    },
    subscribe(listener) {
      listeners.push(listener);
      return () => {};
    },
    onOpen(listener) {
      opens.push(listener);
      return () => {};
    },
    onClose() {
      return () => {};
    },
    close() {},
  };
  const sender = await createSender({
    path: join(dir, "file.txt"),
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relay,
    log() {},
    ...(setupTimeoutMs !== undefined && { setupTimeoutMs }),
    ...(rehostAfterMs !== undefined && { rehostAfterMs }),
    ...(from !== undefined && { from }),
    connect: () => client,
    rtc: fakeRtc(configs),
    createPeer(options) {
      const record = { ...options, closed: false };
      peers.push(record);
      // Makes the connection as peer.ts does: with STUN only, through the class it was given.
      const stun = options.iceServers.map((server) => ({
        urls: [server.urls].flat().filter((url) => url.startsWith("stun:")),
      }));
      new (options.rtc as unknown as new (config: RTCConfiguration) => unknown)({
        iceServers: stun,
      });
      const peer: Peer = {
        handleRelay: async () => {},
        answered: false,
        rejoined() {},
        close() {
          record.closed = true;
        },
      } as unknown as Peer;
      peerMade?.();
      return peer;
    },
  });
  const receive = (message: ServerMessage) => {
    for (const listener of listeners) {
      listener(message);
    }
  };
  const h: Harness = {
    sender,
    sent,
    peers,
    configs,
    receive,
    open() {
      for (const listener of opens) {
        listener();
      }
    },
    async join(linkId, attempt) {
      const hosts = sent.filter((m) => m.t === "host");
      const last = hosts.at(-1);
      const turn = last?.t === "host" && (last.turn || (last.turnLinks ?? []).includes(linkId));
      const before = peers.length;
      const made = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("no peer within 5 s")), 5000);
        peerMade = () => {
          clearTimeout(timer);
          peerMade = undefined;
          resolve();
        };
      });
      receive({ t: "joined", link: linkId, attempt, iceServers: SERVERS, turn });
      await made;
      const peer = peers.at(-1);
      assert.ok(peer && peers.length === before + 1, "a peer was made for the join");
      return peer;
    },
  };
  harness = h;
  return h;
}

test("hosts with turn false and no turnLinks without a grant", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const hosts = h.sent.filter((m) => m.t === "host");
  assert.deepEqual(hosts, [
    { t: "host", links: [], turn: false },
    { t: "host", links: [linkId], turn: false },
  ]);
});

test("the first attempt's connection has no TURN server, even with the relay allowed", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const peer = await h.join(linkId, "a1");
  assert.equal(hasTurn(peer.iceServers), false);
  assert.equal(h.configs.length, 1);
  assert.equal(hasTurn(h.configs[0]?.iceServers), false);
});

test("with the relay allowed, a stall grants the link and the next join connects with TURN", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, "a1");
  h.receive({ t: "turn-up", link: linkId, attempt: "a1" });
  const before = h.sent.length;
  first.onSetupStalled?.();

  assert.equal(first.closed, true, "the stalled connection is closed");
  assert.deepEqual(h.sent.slice(before), [
    { t: "path", link: linkId, path: "failed" },
    { t: "host", links: [linkId], turn: false, turnLinks: [linkId] },
    { t: "refuse", link: linkId, attempt: "a1", reason: "turn" },
  ]);

  const second = await h.join(linkId, "a2");
  assert.equal(hasTurn(second.iceServers), true);
  assert.equal(h.configs.length, 2);
  assert.equal(hasTurn(h.configs[1]?.iceServers), true, "TURN from the start");
});

test("with the relay refused, a stall reports nothing and the deadline reports the path failed", async () => {
  const h = await start(false, 50);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, "a1");
  h.receive({ t: "turn-up", link: linkId, attempt: "a1" });
  const before = h.sent.length;
  first.onSetupStalled?.();

  // No ask, which the command can't answer: the attempt runs on, marked stalled, and the
  // path stays unreported, because the direct route can still open before the deadline.
  assert.deepEqual(h.sent.slice(before), []);
  assert.equal(first.closed, false);
  const stalled = h.sender.state().recipients[0];
  assert.equal(stalled?.status, "connecting");
  assert.equal(stalled?.stalled, true);
  assert.equal(stalled?.ask, undefined);

  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(h.sent.slice(before), [
    { t: "path", link: linkId, path: "failed" },
    { t: "refuse", link: linkId, attempt: "a1", reason: "drop" },
  ]);
  assert.equal(first.closed, true);
  const ended = h.sender.state().recipients[0];
  assert.equal(ended?.status, "waiting");
  assert.equal(ended?.noRelay, true);
  assert.equal(
    h.sent.some((m) => m.t === "host" && m.turnLinks !== undefined),
    false,
  );
  assert.equal(hasTurn(h.configs[0]?.iceServers), false);
});

const ATTEMPT = "AAAAAAAAAAAAAAAAAAAAAA";

test("with the relay refused, a direct route that opens after the stall reports its real path", async () => {
  const h = await start(false, 50);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, ATTEMPT);
  h.receive({ t: "turn-up", link: linkId, attempt: ATTEMPT });
  const before = h.sent.length;
  first.onSetupStalled?.();
  // An open channel that never answers: the transfer stays in flight past the deadline.
  const channel = Object.assign(new EventTarget(), {
    readyState: "open",
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    send() {},
    close() {},
  });
  first.onOpen?.(
    channel as unknown as RTCDataChannel,
    {
      maxMessageSize: 65536,
      path: Promise.resolve("direct"),
    } as unknown as Parameters<NonNullable<PeerOptions["onOpen"]>>[1],
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  const after = h.sent.slice(before);
  assert.deepEqual(
    after.filter((m) => m.t === "path"),
    [{ t: "path", link: linkId, path: "direct" }],
  );
  assert.equal(
    after.some((m) => m.t === "refuse"),
    false,
  );
});

test("a stall without a relay up sends nothing and only marks the recipient", async () => {
  const h = await start(false);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, "a1");
  const before = h.sent.length;
  first.onSetupStalled?.();
  assert.deepEqual(h.sent.slice(before), []);
  assert.equal(h.sender.state().recipients[0]?.stalled, true);
});

test("a stall of a replaced connection is ignored", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, "a1");
  h.receive({ t: "left", link: linkId });
  await h.join(linkId, "a2");
  h.receive({ t: "turn-up", link: linkId, attempt: "a2" });
  const before = h.sent.length;
  first.onSetupStalled?.();
  assert.deepEqual(h.sent.slice(before), []);
  assert.equal(h.sender.state().recipients[0]?.status, "connecting");
});

test("a bad-message after a host with turnLinks drops the grants", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, "a1");
  h.receive({ t: "turn-up", link: linkId, attempt: "a1" });
  first.onSetupStalled?.();
  h.receive({ t: "error", code: "bad-message" } as ServerMessage);
  h.open();
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [linkId], turn: false });
});

test("removing an active recipient closes its connection once and drops its link", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const peer = await h.join(linkId, "a1");
  h.sender.remove(linkId);
  assert.equal(peer.closed, true);
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [], turn: false });
  assert.equal(h.sender.state().recipients.length, 0);
});

test("connects to the signaling address it was given and builds links on the origin", async () => {
  let url = "";
  const client = {
    send: () => true,
    subscribe: () => () => {},
    onOpen: () => () => {},
    onClose: () => () => {},
    close() {},
  } as unknown as SignalingClient;
  const sender = await createSender({
    path: join(dir, "file.txt"),
    origin: "https://fidant.test",
    signalingUrl: "wss://sto.signal.fidant.test/signal",
    log() {},
    connect(options) {
      url = options.url;
      return client;
    },
  });
  try {
    sender.add("Anna");
    assert.equal(url, "wss://sto.signal.fidant.test/signal");
    assert.match(sender.state().recipients[0]?.url ?? "", /^https:\/\/fidant\.test\/r\//);
  } finally {
    sender.close();
  }
});

test("META carries the type guessed from the file's extension and the sender's name", async () => {
  const h = await start(false, undefined, undefined, "Anna");
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const secret = h.sender.state().recipients[0]?.secret ?? "";
  const peer = await h.join(linkId, ATTEMPT);
  const frames: Uint8Array[] = [];
  let gotTwo: () => void = () => {};
  const two = new Promise<void>((resolve) => {
    gotTwo = resolve;
  });
  // Takes INIT and META and never answers, so nothing else is sent.
  const channel = Object.assign(new EventTarget(), {
    readyState: "open",
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    send(data: Uint8Array) {
      frames.push(data.slice());
      if (frames.length === 2) {
        gotTwo();
      }
    },
    close() {},
  });
  peer.onOpen?.(
    channel as unknown as RTCDataChannel,
    {
      maxMessageSize: 65536,
      path: Promise.resolve("direct"),
    } as unknown as Parameters<NonNullable<PeerOptions["onOpen"]>>[1],
  );
  await two;
  const [init, meta] = frames as [Uint8Array, Uint8Array];
  const key = await deriveFileKey(secret, decodeInit(init), ATTEMPT);
  const frame = await new FrameReader(key, "s").decrypt(meta);
  assert.equal(frame.kind, SenderKind.META);
  const decoded = decodeMeta(frame.body);
  assert.equal(decoded.name, "file.txt");
  assert.equal(decoded.type, "text/plain");
  assert.equal(decoded.from, "Anna");
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("already-hosted hosts again after the delay, while the server keeps answering it", async () => {
  const h = await start(false, undefined, 20);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const hosts = () => h.sent.filter((m) => m.t === "host").length;
  const before = hosts();
  h.receive({ t: "error", code: "already-hosted" });
  assert.equal(hosts(), before, "nothing is sent at once");
  await wait(60);
  assert.equal(hosts(), before + 1);
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [linkId], turn: false });
  h.receive({ t: "error", code: "already-hosted" });
  await wait(60);
  assert.equal(hosts(), before + 2);
  // Taken: no answer, so no further host.
  await wait(60);
  assert.equal(hosts(), before + 2);
});

test("close clears a pending re-host", async () => {
  const h = await start(false, undefined, 20);
  h.open();
  h.sender.add("Anna");
  h.receive({ t: "error", code: "already-hosted" });
  const before = h.sent.length;
  h.sender.close();
  await wait(60);
  assert.equal(h.sent.length, before);
});

test("a new socket's host replaces a pending re-host", async () => {
  const h = await start(false, undefined, 20);
  h.open();
  h.sender.add("Anna");
  h.receive({ t: "error", code: "already-hosted" });
  h.open();
  const before = h.sent.length;
  await wait(60);
  assert.equal(h.sent.length, before);
});
