import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { ClientMessage, IceServer, ServerMessage } from "@fidant/protocol";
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

async function start(relay: boolean): Promise<Harness> {
  const sent: ClientMessage[] = [];
  const peers: Harness["peers"] = [];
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
    relay,
    log() {},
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
      receive({ t: "joined", link: linkId, attempt, iceServers: SERVERS, turn });
      // The signal key is derived before the peer is made.
      for (let i = 0; i < 50 && peers.length === before; i++) {
        await new Promise((resolve) => setImmediate(resolve));
      }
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
    { t: "host", links: [linkId], turn: false, turnLinks: [linkId] },
    { t: "refuse", link: linkId, attempt: "a1", reason: "turn" },
  ]);

  const second = await h.join(linkId, "a2");
  assert.equal(hasTurn(second.iceServers), true);
  assert.equal(h.configs.length, 2);
  assert.equal(hasTurn(h.configs[1]?.iceServers), true, "TURN from the start");
});

test("with the relay refused, a stall neither grants nor refuses", async () => {
  const h = await start(false);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, "a1");
  h.receive({ t: "turn-up", link: linkId, attempt: "a1" });
  const before = h.sent.length;
  first.onSetupStalled?.();

  const after = h.sent.slice(before);
  assert.equal(
    after.some((m) => m.t === "refuse"),
    false,
  );
  assert.equal(
    h.sent.some((m) => m.t === "host" && m.turnLinks !== undefined),
    false,
  );
  assert.equal(hasTurn(h.configs[0]?.iceServers), false);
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
