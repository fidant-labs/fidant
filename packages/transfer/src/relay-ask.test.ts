import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { ClientMessage, ServerMessage } from "@fidant/protocol";
import { RELAY_FALLBACK_MS, SLOW_DIRECT_MS } from "./peer.ts";
import {
  ALL_CAPABILITIES,
  createReceiverController,
  type ReceiverEnd,
  type ReceiverEvent,
} from "./receiver-controller.ts";
import { createSenderController } from "./sender-controller.ts";
import { SETUP_TIMEOUT_MS } from "./sender-state.ts";
import type { SignalingClient } from "./signaling-client.ts";

const STUN = [{ urls: ["stun:turn.example:3478"] }];

/** Just enough of RTCPeerConnection for peer.ts to signal; the test sets the states a browser would. */
class FakeConnection {
  static made = 0;
  static async generateCertificate() {
    const byte = (++FakeConnection.made % 256).toString(16).padStart(2, "0");
    const value = Array(32).fill(byte).join(":");
    return { getFingerprints: () => [{ algorithm: "sha-256", value }] };
  }
  readonly sdp: string;
  iceConnectionState = "new";
  connectionState = "new";
  localDescription: { sdp: string } | null = null;
  remoteDescription: { sdp: string } | null = null;
  onconnectionstatechange: (() => void) | null = null;
  /** The other side's checks that arrived; undefined where the stats don't say, as in the CLI and Firefox. */
  requestsReceived: number | undefined;
  readonly channel = { close() {}, onclose: null as (() => void) | null };
  constructor(config: {
    certificates: Awaited<ReturnType<typeof FakeConnection.generateCertificate>>[];
  }) {
    const value = config.certificates[0]?.getFingerprints()[0]?.value;
    const media = "m=application 9 UDP/DTLS/SCTP webrtc-datachannel";
    this.sdp = ["v=0", "s=-", media, `a=fingerprint:sha-256 ${value}`, ""].join("\r\n");
  }
  createDataChannel() {
    return this.channel;
  }
  async setLocalDescription() {
    this.localDescription = { sdp: this.sdp };
  }
  async setRemoteDescription(description: { sdp: string }) {
    this.remoteDescription = description;
  }
  async getStats() {
    return new Map([["P1", { type: "candidate-pair", requestsReceived: this.requestsReceived }]]);
  }
  close() {
    this.connectionState = "closed";
  }
  /** What the browser reports, as `iceConnectionState` and `connectionState`. */
  report(ice: string, connection = ice) {
    this.iceConnectionState = ice;
    this.connectionState = connection;
    this.onconnectionstatechange?.();
  }
}

/** One end's signaling client; `send` hands each message to the fake server. */
function client(send: (message: ClientMessage) => void, closed: () => void = () => {}) {
  const listeners: ((message: ServerMessage) => void)[] = [];
  const opens: (() => void)[] = [];
  const signaling: SignalingClient = {
    send(message) {
      send(message);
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
    onClose: () => () => {},
    async close() {
      closed();
    },
  };
  const receive = (message: ServerMessage) => {
    for (const listener of listeners) {
      listener(message);
    }
  };
  return { signaling, receive, open: () => opens.map((listener) => listener()) };
}

async function until(done: () => boolean, what: string): Promise<void> {
  for (const end = Date.now() + 5000; Date.now() < end && !done(); ) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(done(), `timed out waiting for ${what}`);
}

/**
 * The real sender and receiver controllers and peers, paired by a fake server with the relay not
 * allowed, up to the answer both ends applied. Needs mocked timers.
 */
async function answered(
  t: TestContext,
  { turnUp = true, asks = true, setupTimeoutMs = SETUP_TIMEOUT_MS } = {},
) {
  const connections: Record<"sender" | "recipient", FakeConnection[]> = {
    sender: [],
    recipient: [],
  };
  const rtc = (side: "sender" | "recipient") =>
    class extends FakeConnection {
      constructor(config: ConstructorParameters<typeof FakeConnection>[0]) {
        super(config);
        connections[side].push(this);
      }
    } as unknown as typeof RTCPeerConnection;
  const events: ReceiverEvent[] = [];
  const ends: ReceiverEnd[] = [];
  let recipientEnd: ReturnType<typeof client> | undefined;
  const senderEnd = client((message) => {
    if (message.t === "relay") {
      recipientEnd?.receive(message);
    } else if (message.t === "refuse") {
      recipientEnd?.receive({ t: "refused", reason: message.reason });
    }
  });
  const sender = createSenderController({
    signaling: senderEnd.signaling,
    origin: "https://fidant.test",
    payload: () => undefined,
    relay: "refused",
    asks,
    setupTimeoutMs,
    capabilities: [],
    rtc: rtc("sender"),
  });
  const linkId = sender.add("Ada") ?? "";
  senderEnd.open();
  const secret = sender.state().recipients[0]?.secret ?? "";
  const recipient = createReceiverController({
    link: { linkId, secret },
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    capabilities: ALL_CAPABILITIES,
    rtc: rtc("recipient"),
    connect: () => {
      const end = client(
        (message) => {
          if (message.t === "relay") {
            senderEnd.receive(message);
          } else if (message.t === "join") {
            const { attempt } = message;
            for (const to of [end, senderEnd]) {
              to.receive({ t: "joined", link: linkId, attempt, iceServers: STUN, turn: false });
            }
            for (const to of turnUp ? [end, senderEnd] : []) {
              to.receive({ t: "turn-up", link: linkId, attempt });
            }
          }
        },
        () => senderEnd.receive({ t: "left", link: linkId }),
      );
      recipientEnd = end;
      return end.signaling;
    },
    onEvent: (event) => events.push(event),
    receive: () => assert.fail("no channel opens here"),
    onEnd: (end) => ends.push(end),
  });
  recipient.start();
  recipientEnd?.open();
  await until(() => connections.sender[0]?.remoteDescription != null, "the answer");
  await new Promise((resolve) => setImmediate(resolve));
  t.after(() => Promise.all([sender.close(), recipient.close()]));
  return {
    sender: connections.sender[0] as FakeConnection,
    recipient: connections.recipient[0] as FakeConnection,
    asked: () => sender.state().recipients[0]?.ask !== undefined,
    noRelay: () => sender.state().recipients[0]?.noRelay === true,
    waits: () => ends.length === 0 && events.some((event) => event.type === "relay-wait"),
    ends,
  };
}

const lost: ReceiverEnd = { type: "error", problem: "lost" };

/** Both ends' clocks go on for `ms`, and what each sends the other arrives. */
async function pass(t: TestContext, ms: number) {
  t.mock.timers.tick(ms);
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test("a recipient whose ICE connected waits once the sender, whose didn't, is asked", async (t) => {
  for (const last of ["disconnected", "failed"]) {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const h = await answered(t);
    h.recipient.report("connected", "connecting");
    await pass(t, RELAY_FALLBACK_MS);
    assert.ok(h.asked(), "the sender is asked");
    assert.ok(!h.waits(), "the recipient's path is still up");
    // The sender closed its connection, which the recipient's browser notices.
    h.recipient.report(last);
    await pass(t, 60_000);
    assert.deepEqual(h.ends, [], last);
    assert.ok(h.waits(), last);
    assert.ok(h.asked(), last);
    t.mock.timers.reset();
  }
});

test("a recipient whose connection never says the sender closed it waits at its 30 s timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await answered(t);
  h.recipient.report("connected", "connecting");
  await pass(t, RELAY_FALLBACK_MS);
  await pass(t, 60_000);
  assert.deepEqual(h.ends, []);
  assert.ok(h.waits() && h.asked());
});

test("an ICE that fails within 3 s of the answer, on either end or both, still asks the sender", async (t) => {
  for (const failing of [["recipient"], ["sender"], ["sender", "recipient"]] as const) {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const h = await answered(t);
    for (const side of failing) {
      h[side].report("failed");
    }
    await pass(t, RELAY_FALLBACK_MS - 1);
    assert.deepEqual([h.ends, h.asked(), h.waits()], [[], false, false], `${failing}`);
    await pass(t, 1);
    await pass(t, 60_000);
    assert.deepEqual([h.ends, h.asked(), h.waits()], [[], true, true], `${failing}`);
    t.mock.timers.reset();
  }
});

// As in a Firefox that may use only relay candidates (FID-1016).
test("a sender whose browser closes the unopened channel with the failed ICE is still asked", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await answered(t);
  h.sender.report("failed");
  h.sender.channel.onclose?.();
  await pass(t, RELAY_FALLBACK_MS - 1);
  assert.deepEqual([h.ends, h.asked(), h.waits()], [[], false, false]);
  await pass(t, 1);
  await pass(t, 60_000);
  assert.deepEqual([h.ends, h.asked(), h.waits()], [[], true, true]);
});

// node-datachannel, the CLI's library, reports a lost connection as "closed" on both states.
test("a connection the library reports closed once the stall is due, on either end, asks the sender", async (t) => {
  for (const side of ["recipient", "sender"] as const) {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const h = await answered(t);
    h[side].report("connected");
    await pass(t, RELAY_FALLBACK_MS);
    h[side].report("closed");
    await pass(t, 60_000);
    assert.deepEqual([h.ends, h.asked(), h.waits()], [[], true, true], side);
    t.mock.timers.reset();
  }
});

// A refused certificate reads the same in the library, and the relay can't mend it.
test("a connection the library reports closed before the stall ends the attempt and asks nobody", async (t) => {
  for (const side of ["recipient", "sender"] as const) {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const h = await answered(t);
    h[side].report("closed");
    await pass(t, RELAY_FALLBACK_MS - 1);
    assert.deepEqual([h.ends, h.asked(), h.waits()], [[lost], false, false], side);
    t.mock.timers.reset();
  }
});

test("a recipient whose ICE failed waits only until the sender, whose ICE connected, gives up", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await answered(t);
  h.sender.report("connected", "connecting");
  h.recipient.report("failed");
  await pass(t, 20_000);
  assert.deepEqual(h.ends, [lost]);
  assert.ok(!h.asked());
});

test("no recipient waits for a sender who won't be asked", async (t) => {
  for (const [label, options, ice, connection] of [
    ["no relay is up", { turnUp: false }, "failed", "failed"],
    ["no relay is up, ICE connected", { turnUp: false }, "connected", "connecting"],
    ["nobody can answer", { asks: false }, "failed", "failed"],
    ["nobody can answer, ICE connected", { asks: false }, "connected", "connecting"],
  ] as const) {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const h = await answered(t, options);
    h.recipient.report(ice, connection);
    await pass(t, RELAY_FALLBACK_MS);
    await pass(t, 30_000);
    await pass(t, 30_000);
    assert.deepEqual(h.ends, [lost], label);
    assert.ok(!h.asked(), label);
    t.mock.timers.reset();
  }
});

test("a slow route whose checks arrive at both ends connects with no question and no wait", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await answered(t);
  for (const side of ["sender", "recipient"] as const) {
    h[side].requestsReceived = 1;
    h[side].report("checking", "connecting");
  }
  await pass(t, RELAY_FALLBACK_MS);
  await pass(t, SLOW_DIRECT_MS - RELAY_FALLBACK_MS - 1);
  assert.deepEqual([h.ends, h.asked(), h.waits()], [[], false, false]);
  h.sender.report("connected", "connecting");
  h.recipient.report("connected", "connecting");
  await pass(t, 5_000);
  assert.deepEqual([h.ends, h.asked(), h.waits()], [[], false, false]);
});

test("a slow route that uses up the sender's setup time still ends in the question", async (t) => {
  for (const [label, connects, options] of [
    ["ICE connects but the channel doesn't open", true, {}],
    [
      "the answer came so late that the time is up before the stall",
      false,
      { setupTimeoutMs: 8_000 },
    ],
  ] as const) {
    for (const turnUp of [true, false]) {
      t.mock.timers.enable({ apis: ["setTimeout"] });
      const h = await answered(t, { ...options, turnUp });
      for (const side of ["sender", "recipient"] as const) {
        h[side].requestsReceived = 1;
        h[side].report("checking", "connecting");
      }
      await pass(t, RELAY_FALLBACK_MS);
      if (connects) {
        h.sender.report("connected", "connecting");
        h.recipient.report("connected", "connecting");
      }
      const timeout = "setupTimeoutMs" in options ? options.setupTimeoutMs : SETUP_TIMEOUT_MS;
      await pass(t, timeout - RELAY_FALLBACK_MS - 1);
      assert.deepEqual([h.ends, h.asked(), h.waits()], [[], false, false], label);
      await pass(t, 1);
      assert.equal(h.sender.connectionState, "closed", label);
      if (turnUp) {
        h.recipient.report("disconnected");
        await pass(t, 60_000);
      }
      assert.deepEqual(
        [h.asked(), h.waits(), h.noRelay(), h.ends.length],
        turnUp ? [true, true, false, 0] : [false, false, true, 1],
        `${label}, relay ${turnUp ? "up" : "down"}`,
      );
      t.mock.timers.reset();
    }
  }
});

// An end from before SLOW_DIRECT_MS, the CLI and Firefox all stall at the 3 s.
test("when only one end sees the checks, the other's 3 s rule still ends in the question or the connection", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const senderSees = await answered(t);
  senderSees.sender.requestsReceived = 1;
  for (const side of ["sender", "recipient"] as const) {
    senderSees[side].report("checking", "connecting");
  }
  await pass(t, RELAY_FALLBACK_MS);
  assert.deepEqual([senderSees.asked(), senderSees.waits()], [false, true]);
  assert.equal(senderSees.recipient.connectionState, "connecting", "it can still connect");
  await pass(t, SLOW_DIRECT_MS - RELAY_FALLBACK_MS);
  assert.deepEqual([senderSees.ends, senderSees.asked()], [[], true]);
  t.mock.timers.reset();

  t.mock.timers.enable({ apis: ["setTimeout"] });
  const recipientSees = await answered(t);
  recipientSees.recipient.requestsReceived = 1;
  for (const side of ["sender", "recipient"] as const) {
    recipientSees[side].report("checking", "connecting");
  }
  await pass(t, RELAY_FALLBACK_MS);
  assert.deepEqual([recipientSees.asked(), recipientSees.waits()], [true, false]);
  await pass(t, SLOW_DIRECT_MS - RELAY_FALLBACK_MS);
  assert.deepEqual([recipientSees.ends, recipientSees.waits()], [[], true]);
  t.mock.timers.reset();

  t.mock.timers.enable({ apis: ["setTimeout"] });
  const connects = await answered(t);
  connects.sender.requestsReceived = 1;
  for (const side of ["sender", "recipient"] as const) {
    connects[side].report("checking", "connecting");
  }
  await pass(t, RELAY_FALLBACK_MS);
  assert.deepEqual([connects.asked(), connects.waits()], [false, true]);
  for (const side of ["sender", "recipient"] as const) {
    connects[side].report("connected", "connecting");
  }
  await pass(t, SLOW_DIRECT_MS - RELAY_FALLBACK_MS);
  assert.deepEqual([connects.ends, connects.asked()], [[], false]);
  assert.equal(connects.sender.iceConnectionState, "connected", "neither end closed it");
  assert.equal(connects.recipient.connectionState, "connecting");
});
