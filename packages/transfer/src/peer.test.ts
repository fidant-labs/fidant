import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { checkNumber, commitFingerprint } from "./check.ts";
import { FRAME_VERSION } from "./frames.ts";
import { deriveSignalKey, openSignal, sealSignal } from "./keys.ts";
import { createLink } from "./link.ts";
import {
  candidateAt,
  connectionPath,
  createRecipientPeer,
  createSenderPeer,
  errorName,
  MAX_SKIPPED_SIGNALS,
  PAIR_SETTLE_MS,
  type PeerCloseReason,
  PeerError,
  type PeerOpenInfo,
  type PeerOptions,
  RECOVERY_TIMEOUT_MS,
  RELAY_FALLBACK_MS,
  recipientCertificate,
  SLOW_DIRECT_MS,
  webRtcAvailable,
} from "./peer.ts";
import { closedMarker, relayLine, UNMARKED_VERSION, versionMarker } from "./peer-signal.ts";

const candidate = {
  candidate: "candidate:1 1 udp 2122260223 192.168.1.2 54400 typ host",
  sdpMid: "0",
  sdpMLineIndex: 0,
  usernameFragment: "abcd",
};

function statsWith(local: string, remote: string, selected = true): Map<string, object> {
  return new Map<string, object>([
    ["T1", { type: "transport", ...(selected ? { selectedCandidatePairId: "P1" } : {}) }],
    [
      "P0",
      {
        type: "candidate-pair",
        nominated: false,
        state: "failed",
        localCandidateId: "L0",
        remoteCandidateId: "R0",
      },
    ],
    [
      "P1",
      {
        type: "candidate-pair",
        nominated: true,
        state: "succeeded",
        localCandidateId: "L1",
        remoteCandidateId: "R1",
      },
    ],
    ["L0", { type: "local-candidate", candidateType: "relay" }],
    ["R0", { type: "remote-candidate", candidateType: "relay" }],
    ["L1", { type: "local-candidate", candidateType: local }],
    ["R1", { type: "remote-candidate", candidateType: remote }],
  ]);
}

test("connectionPath reads the selected candidate pair's types", () => {
  assert.equal(connectionPath(statsWith("host", "host")), "direct");
  assert.equal(connectionPath(statsWith("srflx", "host")), "stun");
  assert.equal(connectionPath(statsWith("host", "prflx")), "stun");
  assert.equal(connectionPath(statsWith("host", "relay")), "relay");
  assert.equal(connectionPath(statsWith("relay", "srflx")), "relay");
});

test("connectionPath falls back to the nominated succeeded pair", () => {
  assert.equal(connectionPath(statsWith("relay", "host", false)), "relay");
  assert.equal(connectionPath(statsWith("host", "host", false)), "direct");
});

const RELAY_LINE = "candidate:2 1 udp 16777215 203.0.113.7 49152 typ relay raddr 0.0.0.0 rport 0";

/** Stats whose selected remote candidate is peer-reflexive, at `at` ({ address } or { ip }). */
function prflxAt(at: object): Map<string, object> {
  const stats = statsWith("host", "prflx");
  stats.set("R1", { type: "remote-candidate", candidateType: "prflx", port: 49152, ...at });
  return stats;
}

test("candidateAt keeps a candidate's address, port and type, and no mDNS name", () => {
  assert.deepEqual(candidateAt(RELAY_LINE), ["203.0.113.7 49152", "relay"]);
  assert.deepEqual(candidateAt(`a=${RELAY_LINE}`), ["203.0.113.7 49152", "relay"]);
  assert.deepEqual(candidateAt("candidate:3 1 udp 1 2001:DB8::1 3478 typ relay raddr :: rport 0"), [
    "2001:db8::1 3478",
    "relay",
  ]);
  assert.deepEqual(candidateAt("candidate:1 1 udp 1 ab-1.local 5 typ host"), ["local 5", "host"]);
});

test("connectionPath says relay for a peer-reflexive remote at a signaled relay address", () => {
  const signaled = new Map([candidateAt(RELAY_LINE)]);
  for (const mayRelay of [true, false]) {
    for (const at of [{ address: "203.0.113.7" }, { ip: "203.0.113.7" }]) {
      assert.equal(connectionPath(prflxAt(at), signaled, mayRelay), "relay");
    }
  }
});

test("connectionPath names no path for a peer-reflexive remote that wasn't signaled, unless the relay is off", () => {
  const signaled = new Map([candidateAt(RELAY_LINE)]);
  // Chromium, then Firefox and WebKit, then libdatachannel.
  for (const at of [{ address: "" }, { address: null }, { address: "203.0.113.8" }]) {
    assert.equal(connectionPath(prflxAt(at), signaled, true), undefined);
    assert.equal(connectionPath(prflxAt(at), signaled), "stun");
  }
  // Signaled: by its address, or by the port of an mDNS name that this browser can't resolve.
  for (const [line, at] of [
    ["candidate:1 1 udp 1 203.0.113.8 49152 typ srflx", { address: "203.0.113.8" }],
    ["candidate:1 1 udp 1 ab-1.local 49152 typ host", { address: "" }],
  ] as const) {
    assert.equal(connectionPath(prflxAt(at), new Map([candidateAt(line)]), true), "stun");
  }
});

test("connectionPath takes an mDNS name's port only for a remote at no public address, and never port 9", () => {
  const pathAt = (address: string | null, port = 49152) =>
    connectionPath(
      prflxAt({ address, port }),
      new Map([candidateAt(`candidate:1 1 tcp 1 ab-1.local ${port} typ host`)]),
      true,
    );
  for (const address of [
    "",
    null,
    "10.0.0.2",
    "127.0.0.1",
    "169.254.1.2",
    "172.16.0.2",
    "172.31.0.2",
    "192.168.1.2",
    "::1",
    "FD00::2",
    "fe80::2",
  ]) {
    assert.equal(pathAt(address), "stun", String(address));
    assert.equal(pathAt(address, 9), undefined, `${address}, port 9`);
  }
  for (const address of ["203.0.113.8", "172.32.0.2", "100.10.0.2", "2001:db8::2"]) {
    assert.equal(pathAt(address), undefined, address);
  }
});

test("connectionPath names no path when no pair is selected or a side of it is missing", () => {
  assert.equal(connectionPath(new Map()), undefined);
  // Firefox during a restart: a transport that names no pair.
  assert.equal(connectionPath(new Map([["T1", { type: "transport" }]])), undefined);
  for (const local of ["host", "srflx"]) {
    const stats = statsWith(local, "relay");
    stats.delete("R1");
    assert.equal(connectionPath(stats), undefined, local);
  }
  const ours = statsWith("relay", "host");
  ours.delete("R1");
  assert.equal(connectionPath(ours), "relay");
});

test("errorName keeps only names that are plain identifiers", () => {
  assert.equal(errorName(new DOMException("a=ice-pwd:x", "OperationError")), "OperationError");
  assert.equal(errorName(new TypeError("x")), "TypeError");
  for (const name of ["", "a=ice-pwd:x", "Operation Error", "Error2", "x".repeat(41)]) {
    assert.equal(errorName(Object.assign(new Error("x"), { name })), undefined, name);
  }
  assert.equal(errorName("OperationError"), undefined);
  assert.equal(errorName({ name: "OperationError" }), undefined);
});

const SENDER_FP =
  "00:01:02:03:04:05:06:07:08:09:0A:0B:0C:0D:0E:0F:10:11:12:13:14:15:16:17:18:19:1A:1B:1C:1D:1E:1F";
const RECIPIENT_FP =
  "FF:FE:FD:FC:FB:FA:F9:F8:F7:F6:F5:F4:F3:F2:F1:F0:EF:EE:ED:EC:EB:EA:E9:E8:E7:E6:E5:E4:E3:E2:E1:E0";
const OTHER_FP = SENDER_FP.replace("00:", "AA:");

function resetFake(...fingerprints: string[]) {
  FakePeerConnection.fingerprints = fingerprints;
  FakePeerConnection.readBack = undefined;
  FakePeerConnection.localFingerprint = undefined;
  FakePeerConnection.throwOnConstruct = false;
  FakePeerConnection.stats = statsWith("host", "host");
  FakePeerConnection.statsGate = undefined;
  FakePeerConnection.generated = 0;
  FakePeerConnection.gathers = undefined;
  FakePeerConnection.gatheringEnds = true;
}

function fakeSdp(...lines: string[]): string {
  return ["v=0", "s=-", "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", ...lines, ""].join(
    "\r\n",
  );
}

type FakeCert = { getFingerprints(): { algorithm: string; value: string }[] };
type FakeConfiguration = { iceServers?: RTCIceServer[] | undefined };

// Just enough of RTCPeerConnection for startPeer's signaling; each certificate it
// makes carries the next fingerprint from `fingerprints`.
class FakePeerConnection {
  static fingerprints: string[] = [];
  static last: FakePeerConnection | undefined;
  static readBack: ((sdp: string) => string) | undefined;
  static localFingerprint: string | undefined;
  static throwOnConstruct = false;
  /** What getStats returns. */
  static stats = new Map<string, object>();
  /** When set, getStats waits for it. */
  static statsGate: Promise<void> | undefined;
  /** How many certificates generateCertificate made. */
  static generated = 0;
  /** The candidates one gathering names; unset, the fake never gathers. */
  static gathers: ((config: FakeConfiguration) => string[]) | undefined;
  static gatheringEnds = true;
  static async generateCertificate(): Promise<FakeCert> {
    FakePeerConnection.generated++;
    const value = FakePeerConnection.fingerprints.shift() ?? SENDER_FP;
    return { getFingerprints: () => [{ algorithm: "sha-256", value: value.toLowerCase() }] };
  }
  readonly certificate: FakeCert;
  config: FakeConfiguration;
  /** The ICE servers of each setConfiguration call. */
  configured: unknown[] = [];
  refuseConfiguration = false;
  restarts = 0;
  added: unknown[] = [];
  iceConnectionState = "checking";
  iceGatheringState: string | undefined;
  localDescription: { sdp: string } | null = null;
  remoteDescription: { type: string; sdp: string } | null = null;
  connectionState = "new";
  signalingState = "stable";
  readonly ice = new EventTarget();
  readonly events = new EventTarget();
  addEventListener = this.events.addEventListener.bind(this.events);
  sctp = { transport: { iceTransport: this.ice } };
  channel: { onopen: (() => void) | null; onclose?: (() => void) | null } | undefined;
  onicecandidate: ((event: { candidate: typeof candidate | null }) => void) | null = null;
  onconnectionstatechange = null;
  ondatachannel = null;
  constructor(config: FakeConfiguration & { certificates: FakeCert[] }) {
    if (FakePeerConnection.throwOnConstruct) {
      throw new TypeError("bad iceServers");
    }
    this.config = config;
    this.certificate = config.certificates[0] as FakeCert;
    FakePeerConnection.last = this;
  }
  createDataChannel(label: string) {
    this.channel = { onopen: null };
    return Object.assign(this.channel, { label, ordered: true, binaryType: "", close() {} });
  }
  getConfiguration() {
    return this.config;
  }
  setConfiguration(config: FakeConfiguration) {
    if (this.refuseConfiguration) {
      throw new DOMException("refused", "InvalidModificationError");
    }
    this.config = config;
    this.configured.push(config.iceServers);
  }
  restartIce() {
    this.restarts++;
  }
  async setLocalDescription() {
    // An answer if an offer waits for one, else an offer, as WebRTC 1.0 section 4.4.2 says.
    this.signalingState =
      this.signalingState === "have-remote-offer" ? "stable" : "have-local-offer";
    const [fp] = this.certificate.getFingerprints();
    this.localDescription = {
      sdp: fakeSdp(`a=fingerprint:sha-256 ${FakePeerConnection.localFingerprint ?? fp?.value}`),
    };
    const { gathers } = FakePeerConnection;
    if (gathers) {
      this.gather("new");
      setImmediate(() => {
        this.gather("gathering");
        setImmediate(() => {
          for (const line of gathers(this.config)) {
            this.name(line);
          }
          if (FakePeerConnection.gatheringEnds) {
            this.endGathering();
          }
        });
      });
    }
  }
  gather(state: string) {
    this.iceGatheringState = state;
    this.events.dispatchEvent(new Event("icegatheringstatechange"));
  }
  name(line: string) {
    this.onicecandidate?.({ candidate: { ...candidate, candidate: line } });
    this.events.dispatchEvent(new Event("icecandidate"));
  }
  endGathering() {
    this.gather("complete");
    this.onicecandidate?.({ candidate: null });
  }
  async setRemoteDescription(description: { type: string; sdp: string }) {
    this.signalingState = description.type === "offer" ? "have-remote-offer" : "stable";
    const read = FakePeerConnection.readBack;
    this.remoteDescription = read ? { ...description, sdp: read(description.sdp) } : description;
  }
  async addIceCandidate(candidate?: unknown) {
    this.added.push(candidate);
  }
  async getStats() {
    await FakePeerConnection.statsGate;
    return FakePeerConnection.stats;
  }
  close() {
    this.connectionState = "closed";
  }
}
(globalThis as { RTCPeerConnection?: unknown }).RTCPeerConnection = FakePeerConnection;

// Taken before any test mocks the timers, so waiting for signals still works.
const realSetTimeout = globalThis.setTimeout;

/** `wait` false returns before the peer's own first signals went out; `marked` relays this version's marker, as the other page sends it first. */
async function harness(
  side: "s" | "r",
  check?: boolean,
  iceServers: RTCIceServer[] = [],
  wait = true,
  marked = wait,
  callbacks: Pick<
    PeerOptions,
    | "onStalled"
    | "onDisconnected"
    | "onPath"
    | "onRelayAdded"
    | "onOffer"
    | "onLinkClosed"
    | "certificate"
    | "rtc"
    | "relayFallbackMs"
    | "relayFromStart"
    | "relayAllowed"
  > = {},
) {
  const { linkId, secret } = createLink("https://localhost");
  const key = await deriveSignalKey(secret, linkId);
  const attempt = "A".repeat(22);
  const sent: unknown[] = [];
  const closes: Array<{ reason: PeerCloseReason; detail?: string | undefined }> = [];
  const opens: PeerOpenInfo[] = [];
  const stalls: number[] = [];
  const options = {
    signaling: {
      send(message: { t: string; data?: string }) {
        if (message.t === "relay" && message.data) {
          sent.push(openSignal(key, linkId, attempt, side, message.data));
        }
        return true;
      },
    },
    linkId,
    attempt,
    signalKey: key,
    iceServers,
    ...(check === undefined ? {} : { check }),
    ...callbacks,
    onOpen: (_channel: RTCDataChannel, info: PeerOpenInfo) => opens.push(info),
    onClose: (reason: PeerCloseReason, detail?: string) => closes.push({ reason, detail }),
    onSetupStalled: () => stalls.push(1),
  };
  const peer = side === "s" ? createSenderPeer(options) : createRecipientPeer(options);
  const from = side === "s" ? "r" : "s";
  // Signals reach the peer in the order they were relayed, as through the server, even
  // when a test relays several at once and a later one is sealed first (FID-458).
  let sealing: Promise<unknown> = Promise.resolve();
  const relayFrom = (otherAttempt: string, payload: unknown) => {
    const sealed = sealing.then(() => sealSignal(key, linkId, otherAttempt, from, payload));
    sealing = sealed.catch(() => {});
    return sealed.then((data) => peer.handleRelay(data));
  };
  const relay = (payload: unknown) => relayFrom(attempt, payload);
  const settle = () => new Promise((resolve) => realSetTimeout(resolve, 10));
  /** Every signal sent after the version marker so far, once at least `count` of them went out. */
  const signals = async (count = 0) => {
    for (let i = 0; i < 500 && sent.length < count + 1 && closes.length === 0; i++) {
      await settle();
    }
    await settle();
    const [marker, ...rest] = await Promise.all(sent);
    assert.deepEqual(marker, versionMarker(FRAME_VERSION), "the first signal is the marker");
    return rest;
  };
  if (wait) {
    // A peer that fails drops what it has not sealed yet, so wait for its own first signals.
    await signals(side === "r" ? 1 : 0);
  }
  if (marked) {
    await relay(versionMarker(FRAME_VERSION));
  }
  return { peer, relay, relayFrom, signals, closes, opens, stalls };
}

test("the sender offers only after the recipient's commitment, with its check setting", async () => {
  FakePeerConnection.fingerprints = [SENDER_FP];
  const h = await harness("s", true);
  assert.deepEqual(await h.signals(), []);
  await h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
  const [offer] = (await h.signals(1)) as Array<{ kind: string; sdp: string; check: boolean }>;
  assert.equal(offer?.kind, "offer");
  assert.equal(offer?.check, true);
  assert.match(offer?.sdp ?? "", new RegExp(SENDER_FP.toLowerCase()));
  assert.deepEqual(h.closes, []);
});

test("onOffer is called once when the offer went out, and never when the peer closed first", async () => {
  FakePeerConnection.fingerprints = [SENDER_FP];
  const offers: number[] = [];
  const onOffer = () => offers.push(1);
  const h = await harness("s", false, [], true, true, { onOffer });
  assert.deepEqual(offers, []);
  await h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
  await h.signals(1);
  assert.deepEqual(offers, [1]);

  const closed = await harness("s", false, [], true, true, { onOffer });
  await closed.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
  closed.peer.close();
  await closed.signals();
  assert.deepEqual(offers, [1]);
});

test("an answer that matches the commitment opens with both fingerprints' number", async () => {
  FakePeerConnection.fingerprints = [SENDER_FP];
  const h = await harness("s");
  await h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
  await h.relay({ kind: "answer", sdp: fakeSdp(`a=fingerprint:sha-256 ${RECIPIENT_FP}`) });
  FakePeerConnection.last?.channel?.onopen?.();
  const [info] = h.opens;
  assert.equal(info?.check, false);
  assert.equal(await info?.checkNumber, await checkNumber(SENDER_FP, RECIPIENT_FP));
  assert.deepEqual(h.closes, []);
});

test("the sender refuses an answer that does not match the commitment", async () => {
  FakePeerConnection.fingerprints = [SENDER_FP];
  const h = await harness("s");
  await h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
  await h.relay({ kind: "answer", sdp: fakeSdp(`a=fingerprint:sha-256 ${OTHER_FP}`) });
  assert.deepEqual(h.closes, [
    { reason: "bad-signal", detail: "answer does not match the commitment" },
  ]);
  assert.equal(FakePeerConnection.last?.remoteDescription, null);
});

test("the sender refuses an answer before any commitment", async () => {
  FakePeerConnection.fingerprints = [SENDER_FP];
  const h = await harness("s");
  await h.relay({ kind: "answer", sdp: fakeSdp(`a=fingerprint:sha-256 ${RECIPIENT_FP}`) });
  assert.equal(h.closes[0]?.reason, "bad-signal");
  assert.deepEqual(await h.signals(), []);
});

test("the sender refuses a second commitment", async () => {
  FakePeerConnection.fingerprints = [SENDER_FP];
  const h = await harness("s");
  const hash = await commitFingerprint(RECIPIENT_FP);
  await h.relay({ kind: "commit", hash });
  await h.relay({ kind: "commit", hash });
  assert.equal(h.closes[0]?.reason, "bad-signal");
});

test("the recipient sends its version marker, then commits to its certificate", async () => {
  FakePeerConnection.fingerprints = [RECIPIENT_FP];
  const h = await harness("r");
  assert.deepEqual(await h.signals(1), [
    { kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) },
  ]);
});

test("the recipient answers an offer, keeps its check flag and refuses a commitment", async () => {
  FakePeerConnection.fingerprints = [RECIPIENT_FP];
  const h = await harness("r");
  assert.equal(h.peer.answered, false);
  await h.relay({ kind: "offer", sdp: fakeSdp(`a=fingerprint:sha-256 ${SENDER_FP}`), check: true });
  assert.equal(h.peer.answered, true);
  assert.equal(h.peer.check, true, "known before the channel opens");
  const [, answer] = (await h.signals(2)) as Array<{ kind: string }>;
  assert.equal(answer?.kind, "answer");
  const pc = FakePeerConnection.last as unknown as {
    ondatachannel: (event: { channel: object }) => void;
  };
  const channel: { onopen: (() => void) | null } = { onopen: null };
  pc.ondatachannel({
    channel: Object.assign(channel, { label: "fidant", ordered: true, close() {} }),
  });
  channel.onopen?.();
  const [info] = h.opens;
  assert.equal(info?.check, true);
  assert.equal(await info?.checkNumber, await checkNumber(SENDER_FP, RECIPIENT_FP));

  await h.relay({ kind: "commit", hash: await commitFingerprint(SENDER_FP) });
  assert.equal(h.closes[0]?.reason, "bad-signal");
});

test("the recipient refuses an offer with a second fingerprint of another algorithm", async () => {
  FakePeerConnection.fingerprints = [RECIPIENT_FP];
  const h = await harness("r");
  await h.relay({
    kind: "offer",
    sdp: fakeSdp(`a=fingerprint:sha-256 ${SENDER_FP}`, `a=fingerprint:sha-1 ${OTHER_FP}`),
    check: false,
  });
  assert.equal(h.closes[0]?.reason, "bad-signal");
  assert.equal(FakePeerConnection.last?.remoteDescription, null);
});

test("the recipient sends no answer and no number when the browser read another fingerprint", async () => {
  for (const read of [
    (sdp: string) => sdp.replace(SENDER_FP, OTHER_FP),
    (sdp: string) => `${sdp}a=fingerprint:sha-256 ${OTHER_FP}\r\n`,
  ]) {
    resetFake(RECIPIENT_FP);
    FakePeerConnection.readBack = read;
    const h = await harness("r");
    // The commit goes out before the offer arrives; closing first would drop it.
    await h.signals(1);
    await h.relay({
      kind: "offer",
      sdp: fakeSdp(`a=fingerprint:sha-256 ${SENDER_FP}`),
      check: true,
    });
    assert.deepEqual(h.closes, [
      { reason: "bad-signal", detail: "the browser read another fingerprint" },
    ]);
    assert.equal(h.peer.answered, false);
    assert.deepEqual(await h.signals(1), [
      { kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) },
    ]);
  }
});

test("the sender opens no number when the browser read another fingerprint", async () => {
  for (const read of [
    (sdp: string) => sdp.replace(RECIPIENT_FP, OTHER_FP),
    (sdp: string) => `${sdp}a=fingerprint:sha-256 ${OTHER_FP}\r\n`,
  ]) {
    resetFake(SENDER_FP);
    FakePeerConnection.readBack = read;
    const h = await harness("s");
    await h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
    FakePeerConnection.last?.channel?.onopen?.();
    const [info] = h.opens;
    assert.ok(info);
    await h.relay({ kind: "answer", sdp: fakeSdp(`a=fingerprint:sha-256 ${RECIPIENT_FP}`) });
    assert.deepEqual(h.closes, [
      { reason: "bad-signal", detail: "the browser read another fingerprint" },
    ]);
    const pending = new Promise((resolve) => realSetTimeout(resolve, 10, "pending"));
    assert.equal(await Promise.race([info.checkNumber, pending]), "pending");
  }
});

test("the recipient fails locally when its answer names another certificate", async () => {
  resetFake(RECIPIENT_FP);
  FakePeerConnection.localFingerprint = OTHER_FP;
  const h = await harness("r");
  await h.signals(1);
  await h.relay({ kind: "offer", sdp: fakeSdp(`a=fingerprint:sha-256 ${SENDER_FP}`), check: true });
  assert.equal(h.closes[0]?.reason, "setup-failed");
  assert.equal(h.peer.answered, false);
  assert.equal((await h.signals(1)).length, 1);
});

/** Waits until the peer closes. A peer whose setup fails may drop its version marker unsent, so `signals()` can't be used. */
async function failed(closes: unknown[]): Promise<void> {
  for (let i = 0; i < 500 && closes.length === 0; i++) {
    await new Promise((resolve) => realSetTimeout(resolve, 10));
  }
}

test("a recipient whose certificate has no sha-256 fingerprint closes as unsupported", async () => {
  resetFake("XX");
  const h = await harness("r", undefined, [], false);
  await failed(h.closes);
  assert.equal(h.closes[0]?.reason, "unsupported");
});

/** Calls `body` with RTCPeerConnection replaced by `value`, then puts the fake back. */
async function withRtc(value: unknown, body: () => Promise<void>): Promise<void> {
  const g = globalThis as { RTCPeerConnection?: unknown };
  g.RTCPeerConnection = value;
  try {
    await body();
  } finally {
    g.RTCPeerConnection = FakePeerConnection;
  }
}

async function rejectsAsUnsupported(promise: Promise<unknown>): Promise<void> {
  await assert.rejects(
    promise,
    (error: unknown) => error instanceof PeerError && error.reason === "unsupported",
  );
}

test("webRtcAvailable needs RTCPeerConnection and its generateCertificate", async () => {
  assert.equal(webRtcAvailable(), true);
  await withRtc(undefined, async () => assert.equal(webRtcAvailable(), false));
  await withRtc(class {}, async () => assert.equal(webRtcAvailable(), false));
});

test("recipientCertificate rejects as unsupported where WebRTC is missing", async () => {
  await withRtc(undefined, () => rejectsAsUnsupported(recipientCertificate()));
  await withRtc(class {}, () => rejectsAsUnsupported(recipientCertificate()));
});

test("recipientCertificate rejects as unsupported without a sha-256 fingerprint", async () => {
  resetFake("XX");
  await rejectsAsUnsupported(recipientCertificate());
  const sha1Only = class extends FakePeerConnection {
    static override async generateCertificate(): Promise<FakeCert> {
      return { getFingerprints: () => [{ algorithm: "sha-1", value: "AB:CD" }] };
    }
  };
  await withRtc(sha1Only, () => rejectsAsUnsupported(recipientCertificate()));
});

test("recipientCertificate passes on the browser's own error", async () => {
  const failing = class extends FakePeerConnection {
    static override async generateCertificate(): Promise<FakeCert> {
      throw new DOMException("no key", "OperationError");
    }
  };
  await withRtc(failing, () =>
    assert.rejects(
      recipientCertificate(),
      (error: unknown) =>
        !(error instanceof PeerError) && (error as Error).name === "OperationError",
    ),
  );
});

test("recipientCertificate makes a fresh certificate on each call", async () => {
  resetFake(RECIPIENT_FP, OTHER_FP);
  const first = await recipientCertificate();
  const second = await recipientCertificate();
  assert.equal(FakePeerConnection.generated, 2);
  assert.notEqual(first, second);
  assert.equal(first.getFingerprints()[0]?.value, RECIPIENT_FP.toLowerCase());
  assert.equal(second.getFingerprints()[0]?.value, OTHER_FP.toLowerCase());
});

test("a recipient given a certificate uses it and commits to its fingerprint", async () => {
  resetFake(RECIPIENT_FP);
  const certificate = await recipientCertificate();
  FakePeerConnection.fingerprints = [OTHER_FP];
  FakePeerConnection.generated = 0;
  const h = await harness("r", undefined, [], true, true, { certificate });
  assert.equal(FakePeerConnection.generated, 0);
  assert.equal(lastPc().certificate, certificate);
  const [commit] = await h.signals(1);
  assert.deepEqual(commit, { kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
  await h.relay({ kind: "offer", sdp: fakeSdp(`a=fingerprint:sha-256 ${SENDER_FP}`), check: true });
  const [, answer] = (await h.signals(2)) as Array<{ kind: string; sdp: string }>;
  assert.equal(answer?.kind, "answer");
  assert.match(answer?.sdp ?? "", new RegExp(RECIPIENT_FP.toLowerCase()));
  assert.deepEqual(h.closes, []);
});

test("a recipient without a certificate still makes its own", async () => {
  resetFake(RECIPIENT_FP);
  const h = await harness("r");
  assert.equal(FakePeerConnection.generated, 1);
  const [commit] = await h.signals(1);
  assert.deepEqual(commit, { kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
});

test("a connection that will not construct closes as setup-failed, not unsupported", async () => {
  resetFake(SENDER_FP);
  FakePeerConnection.throwOnConstruct = true;
  const h = await harness("s", undefined, [], false);
  await failed(h.closes);
  assert.equal(h.closes[0]?.reason, "setup-failed");
});

test("a browser without RTCPeerConnection closes as unsupported", async () => {
  const g = globalThis as { RTCPeerConnection?: unknown };
  g.RTCPeerConnection = undefined;
  try {
    resetFake(SENDER_FP);
    const h = await harness("s", undefined, [], false);
    await failed(h.closes);
    assert.equal(h.closes[0]?.reason, "unsupported");
  } finally {
    g.RTCPeerConnection = FakePeerConnection;
  }
});

test("a sender given rtc builds from it where there is no global RTCPeerConnection", async () => {
  class HostPeerConnection extends FakePeerConnection {}
  const g = globalThis as { RTCPeerConnection?: unknown };
  g.RTCPeerConnection = undefined;
  try {
    resetFake(SENDER_FP);
    FakePeerConnection.last = undefined;
    const rtc = HostPeerConnection as unknown as typeof RTCPeerConnection;
    // The harness waits for the version marker and checks it is the first signal.
    const h = await harness("s", undefined, [], true, false, { rtc });
    const built: unknown = FakePeerConnection.last;
    assert.ok(built instanceof HostPeerConnection);
    assert.equal(FakePeerConnection.generated, 1);
    assert.deepEqual(h.closes, []);
    h.peer.close();
  } finally {
    g.RTCPeerConnection = FakePeerConnection;
  }
});

test("an rtc without generateCertificate closes as unsupported", async () => {
  class NoCertificates {}
  const g = globalThis as { RTCPeerConnection?: unknown };
  g.RTCPeerConnection = undefined;
  try {
    resetFake(SENDER_FP);
    const rtc = NoCertificates as unknown as typeof RTCPeerConnection;
    const h = await harness("s", undefined, [], false, false, { rtc });
    await failed(h.closes);
    assert.equal(h.closes[0]?.reason, "unsupported");
  } finally {
    g.RTCPeerConnection = FakePeerConnection;
  }
});

test("after the answer the sender ignores signals sealed for another attempt or garbage", async () => {
  resetFake(SENDER_FP);
  const h = await harness("s");
  await h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
  await h.relay({ kind: "answer", sdp: fakeSdp(`a=fingerprint:sha-256 ${RECIPIENT_FP}`) });
  await h.relayFrom("B".repeat(22), {
    kind: "commit",
    hash: await commitFingerprint(OTHER_FP),
  });
  await h.peer.handleRelay("not a sealed signal");
  assert.deepEqual(h.closes, []);
  FakePeerConnection.last?.channel?.onopen?.();
  assert.equal(h.opens.length, 1);
});

test("a channel that fires open twice opens the transfer once", async () => {
  resetFake(SENDER_FP);
  const h = await harness("s");
  await h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
  await h.relay({ kind: "answer", sdp: fakeSdp(`a=fingerprint:sha-256 ${RECIPIENT_FP}`) });
  FakePeerConnection.last?.channel?.onopen?.();
  FakePeerConnection.last?.channel?.onopen?.();
  assert.equal(h.opens.length, 1);
  assert.deepEqual(h.closes, []);
});

test("before the answer the sender still closes on a signal that does not open", async () => {
  resetFake(SENDER_FP);
  const h = await harness("s");
  await h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
  await h.relayFrom("B".repeat(22), { kind: "ice", candidate: null });
  assert.equal(h.closes[0]?.reason, "bad-signal");
});

test("the recipient closes on a signal that does not open, even after its answer", async () => {
  resetFake(RECIPIENT_FP);
  const h = await harness("r");
  await h.relay({ kind: "offer", sdp: fakeSdp(`a=fingerprint:sha-256 ${SENDER_FP}`), check: true });
  await h.peer.handleRelay("not a sealed signal");
  assert.equal(h.closes[0]?.reason, "bad-signal");
});

test("a sender whose first signal doesn't open closes as unreadable, before it says anything of itself", async () => {
  resetFake(SENDER_FP);
  const h = await harness("s", false, [], true, false);
  await h.relayFrom("B".repeat(22), versionMarker(FRAME_VERSION));
  assert.equal(h.closes[0]?.reason, "unreadable");
  assert.equal(FakePeerConnection.last?.localDescription ?? null, null);
});

test("a recipient skips what an earlier attempt's sender still had on its way, and answers the offer after it", async () => {
  resetFake(RECIPIENT_FP);
  const h = await harness("r", undefined, [], true, false);
  const offer = { kind: "offer", sdp: fakeSdp(`a=fingerprint:sha-256 ${SENDER_FP}`), check: false };
  assert.equal(h.peer.unread, false);
  await h.relayFrom("B".repeat(22), offer);
  await h.relayFrom("B".repeat(22), { kind: "ice", candidate: null });
  assert.equal(h.peer.unread, true);
  assert.equal(h.peer.answered, false, "the earlier offer is never answered");
  await h.relay(versionMarker(FRAME_VERSION));
  assert.equal(h.peer.unread, false);
  await h.relay(offer);
  assert.equal(h.peer.answered, true);
  assert.deepEqual(h.closes, []);
});

test("a recipient refuses an offer whose version marker didn't open, and any signal that doesn't open after one that did", async () => {
  for (const marked of [false, true]) {
    resetFake(RECIPIENT_FP);
    const h = await harness("r", undefined, [], true, marked);
    await h.peer.handleRelay("not a sealed signal");
    await h.relay({
      kind: "offer",
      sdp: fakeSdp(`a=fingerprint:sha-256 ${SENDER_FP}`),
      check: false,
    });
    assert.equal(h.closes[0]?.reason, "bad-signal");
    assert.equal(h.peer.answered, false);
  }
});

test("a recipient skips a bounded number of signals that don't open", async () => {
  resetFake(RECIPIENT_FP);
  const h = await harness("r", undefined, [], true, false);
  for (let i = 0; i < MAX_SKIPPED_SIGNALS; i++) {
    await h.peer.handleRelay("not a sealed signal");
  }
  assert.equal(h.closes.length, 0);
  await h.peer.handleRelay("not a sealed signal");
  assert.equal(h.closes[0]?.reason, "bad-signal");
});

test("neither side describes itself before a getStats round trip", async () => {
  for (const side of ["s", "r"] as const) {
    resetFake(side === "s" ? SENDER_FP : RECIPIENT_FP);
    let open = () => {};
    FakePeerConnection.statsGate = new Promise((resolve) => {
      open = resolve;
    });
    // Relayed signals wait behind setup, so they are not awaited until the gate opens.
    const h = await harness(side, undefined, [], true, false);
    const relayed = Promise.all([
      h.relay(versionMarker(FRAME_VERSION)),
      side === "s"
        ? h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) })
        : h.relay({
            kind: "offer",
            sdp: fakeSdp(`a=fingerprint:sha-256 ${SENDER_FP}`),
            check: false,
          }),
    ]);
    // Long enough for the relayed signals to reach describe() without the barrier.
    await new Promise((resolve) => realSetTimeout(resolve, 50));
    const before = side === "s" ? [] : ["commit"];
    assert.deepEqual(await kinds(h, before.length), before);
    assert.equal(lastPc().localDescription, null);
    open();
    await relayed;
    const described = side === "s" ? "offer" : "answer";
    assert.deepEqual(await kinds(h, before.length + 1), [...before, described]);
    assert.deepEqual(h.closes, []);
  }
});

const stun = "stun:turn.example:3478";
const relayServers: RTCIceServer[] = [
  { urls: [stun, "turn:turn.example:3478?transport=udp"], username: "u", credential: "c" },
  { urls: "turns:turn.example:443?transport=tcp", username: "u", credential: "c" },
];
const stunServers: RTCIceServer[] = [{ urls: [stun] }];
const sdpWith = (fingerprint: string, ufrag: string) =>
  fakeSdp(`a=fingerprint:sha-256 ${fingerprint}`, `a=ice-ufrag:${ufrag}`);
const ice = (usernameFragment: string | null) => ({
  kind: "ice",
  candidate: { ...candidate, usernameFragment },
});

function lastPc(): FakePeerConnection {
  assert.ok(FakePeerConnection.last, "no connection yet");
  return FakePeerConnection.last;
}

/** The clock goes on for `ms`, and a stats read it started ends. */
async function pass(t: TestContext, ms: number) {
  t.mock.timers.tick(ms);
  await new Promise((resolve) => setImmediate(resolve));
}

/** The kinds of the signals sent, once there are `count`. */
async function kinds(h: { signals(count: number): Promise<unknown[]> }, count: number) {
  return ((await h.signals(count)) as Array<{ kind: string }>).map((s) => s.kind);
}

// Each answered helper waits for its own description to go out: the peer seals it after
// handleRelay returns and drops it if a test closes the peer first.
/** A sender that took the recipient's commitment and its answer, ICE username fragment "r1". */
async function answeredSender(servers = relayServers, onRelayAdded?: () => void) {
  resetFake(SENDER_FP);
  const h = await harness(
    "s",
    undefined,
    servers,
    true,
    true,
    onRelayAdded ? { onRelayAdded } : {},
  );
  await h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
  await h.signals(1);
  await h.relay({ kind: "answer", sdp: sdpWith(RECIPIENT_FP, "r1") });
  return { ...h, pc: lastPc() };
}

/** An offer's SDP from a sender that allows the relay. */
const allowingSdp = sdpWith(SENDER_FP, "s1") + relayLine(true);

/** A recipient that answered an offer with ICE username fragment "s1". */
async function answeredRecipient(servers = relayServers, onRelayAdded?: () => void) {
  resetFake(RECIPIENT_FP);
  const h = await harness(
    "r",
    undefined,
    servers,
    true,
    true,
    onRelayAdded ? { onRelayAdded } : {},
  );
  await h.relay({ kind: "offer", sdp: allowingSdp, check: false });
  await h.signals(2);
  return { ...h, pc: lastPc() };
}

/** An answered sender whose relay fallback fired. Needs mocked timers. */
async function restartedSender(t: TestContext) {
  const sender = await answeredSender();
  t.mock.timers.tick(RELAY_FALLBACK_MS);
  assert.deepEqual(await kinds(sender, 2), ["offer", "restart-offer"]);
  return sender;
}

test("both sides start with the STUN URLs only", async () => {
  for (const side of ["s", "r"] as const) {
    resetFake();
    const h = await harness(side, undefined, relayServers);
    await h.relay(ice(null));
    assert.deepEqual(lastPc().config.iceServers, [{ urls: [stun] }], side);
  }
});

test("a sender whose browser has no address of its own offers the relay at once, if allowed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const relayOnly = (config: FakeConfiguration) =>
    config.iceServers === relayServers ? [RELAY_LINE] : [""];
  const withHost = () => [candidate.candidate, ""];
  const rtc = FakePeerConnection as unknown as typeof RTCPeerConnection;
  for (const [label, servers, gathers, given, lines] of [
    ["relay only, allowed", relayServers, relayOnly, {}, [RELAY_LINE, undefined]],
    ["relay only, not allowed", stunServers, relayOnly, {}, ["", undefined]],
    ["the CLI", relayServers, () => [], { rtc }, [undefined]],
    ["an address of its own", relayServers, withHost, {}, [candidate.candidate, "", undefined]],
  ] as const) {
    const relayed = label === "relay only, allowed";
    resetFake(SENDER_FP);
    FakePeerConnection.gathers = gathers;
    let adds = 0;
    const onRelayAdded = () => adds++;
    const h = await harness("s", undefined, servers, true, true, { onRelayAdded, ...given });
    const first = lastPc();
    await h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
    const pc = lastPc();
    const sent = (await h.signals(1 + lines.length)) as Array<{
      kind: string;
      candidate: typeof candidate | null;
    }>;
    assert.deepEqual(pc.config.iceServers, relayed ? relayServers : stunServers, label);
    assert.equal(adds, relayed ? 1 : 0, label);
    assert.deepEqual(
      [first.connectionState, first === pc],
      relayed ? ["closed", false] : ["new", true],
      label,
    );
    assert.equal(first.channel?.onclose === null, relayed, label);
    assert.equal(pc.certificate, first.certificate, label);
    assert.deepEqual(
      sent.map((s) => (s.kind === "ice" ? s.candidate?.candidate : s.kind)),
      ["offer", ...lines],
      label,
    );
    await h.relay({ kind: "answer", sdp: sdpWith(RECIPIENT_FP, "r1") });
    t.mock.timers.tick(RELAY_FALLBACK_MS);
    await h.relay(ice("r1"));
    assert.equal(adds, servers === relayServers ? 1 : 0, `${label}, after 3 s`);
    assert.deepEqual(h.closes, [], label);
  }
});

async function untilGathering(pc: FakePeerConnection): Promise<void> {
  while (!pc.localDescription) {
    await new Promise((resolve) => realSetTimeout(resolve, 5));
  }
}

test("a sender whose gathering doesn't end offers as before: at its first address, or after 500 ms", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const names of [true, false]) {
    resetFake(SENDER_FP);
    FakePeerConnection.gathers = () => [];
    FakePeerConnection.gatheringEnds = false;
    let adds = 0;
    const h = await harness("s", undefined, relayServers, true, true, {
      onRelayAdded: () => adds++,
    });
    const pc = lastPc();
    const committed = h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
    await untilGathering(pc);
    assert.deepEqual(await h.signals(), []);
    if (names) {
      pc.name(candidate.candidate);
      assert.deepEqual(await kinds(h, 2), ["offer", "ice"]);
    } else {
      t.mock.timers.tick(499);
      assert.deepEqual(await h.signals(), []);
      t.mock.timers.tick(1);
      assert.deepEqual(await kinds(h, 1), ["offer"]);
      pc.endGathering();
      assert.deepEqual(await kinds(h, 2), ["offer", "ice"]);
    }
    await committed;
    assert.equal(lastPc(), pc);
    assert.deepEqual([pc.config.iceServers, adds], [stunServers, 0]);
    await h.relay({ kind: "answer", sdp: sdpWith(RECIPIENT_FP, "r1") });
    t.mock.timers.tick(RELAY_FALLBACK_MS - 1);
    await h.relay(ice("r1"));
    assert.equal(adds, 0);
    t.mock.timers.tick(1);
    assert.deepEqual(await kinds(h, 3), ["offer", "ice", "restart-offer"]);
    assert.deepEqual([lastPc() === pc, adds, h.closes], [true, 1, []]);
  }
});

test("a sender closed while it looks for an address makes no offer and no second connection", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  resetFake(SENDER_FP);
  FakePeerConnection.gathers = () => [];
  FakePeerConnection.gatheringEnds = false;
  let adds = 0;
  const h = await harness("s", undefined, relayServers, true, true, { onRelayAdded: () => adds++ });
  const pc = lastPc();
  const committed = h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
  await untilGathering(pc);
  assert.deepEqual(await h.signals(), []);
  h.peer.close();
  pc.gather("complete");
  await committed;
  assert.deepEqual([await h.signals(), h.closes, adds], [[], [], 0]);
  assert.deepEqual([lastPc() === pc, pc.connectionState], [true, "closed"]);
});

test("a channel that closes ends the peer at once, unless its ICE failed with no relay allowed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const [label, servers, state, ends, prepare] of [
    ["relay allowed", relayServers, "failed", true],
    ["not failed", stunServers, "connecting", true],
    ["ICE connected", stunServers, "failed", true, (pc) => pathUp(pc, "connected")],
    [
      "opened before",
      stunServers,
      "failed",
      true,
      (pc) => {
        const drop = pathUp(pc, "open");
        pc.channel?.onopen?.();
        drop();
      },
    ],
    ["failed, no relay", stunServers, "failed", false],
  ] as Array<[string, RTCIceServer[], string, boolean, ((pc: FakePeerConnection) => void)?]>) {
    const { pc, closes } = await answeredSender(servers);
    prepare?.(pc);
    // The channel's event comes first.
    pc.connectionState = state;
    pc.channel?.onclose?.();
    const expected = ends ? [{ reason: "channel-closed", detail: undefined }] : [];
    assert.deepEqual(closes, expected, label);
  }
});

test("a recipient after a grant starts with the relay, and only there", async () => {
  for (const [label, side, servers, relayFromStart, expected] of [
    ["granted recipient", "r", relayServers, true, relayServers],
    ["recipient", "r", relayServers, false, stunServers],
    ["granted recipient without TURN", "r", stunServers, true, stunServers],
    ["sender", "s", relayServers, true, stunServers],
  ] as const) {
    resetFake();
    const h = await harness(side, undefined, servers, true, true, { relayFromStart });
    await h.relay(ice(null));
    assert.deepEqual(lastPc().config.iceServers, expected, label);
  }
});

test("the sender's offer ends with its own choice on the relay, of one length, whatever servers it has", async () => {
  for (const servers of [relayServers, stunServers, []]) {
    for (const [relayAllowed, line] of [
      [true, "a=fidant-relay:yes\r\n"],
      [false, "a=fidant-relay:off\r\n"],
    ] as const) {
      resetFake(SENDER_FP);
      const h = await harness("s", undefined, servers, true, true, { relayAllowed });
      await h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
      const [offer] = (await h.signals(1)) as Array<{ sdp: string }>;
      assert.ok(offer?.sdp.endsWith(`\r\n${line}`), line);
    }
  }
  assert.equal(relayLine(true).length, relayLine(false).length);
});

test("the connection that replaces a refused relay's answers only after its own getStats round trip", async () => {
  resetFake(RECIPIENT_FP);
  const h = await harness("r", undefined, relayServers, true, true, { relayFromStart: true });
  let open = () => {};
  FakePeerConnection.statsGate = new Promise((resolve) => {
    open = resolve;
  });
  const relayed = h.relay({
    kind: "offer",
    sdp: fakeSdp(`a=fingerprint:sha-256 ${SENDER_FP}`) + relayLine(false),
    check: false,
  });
  await new Promise((resolve) => realSetTimeout(resolve, 50));
  assert.deepEqual(lastPc().config.iceServers, stunServers);
  assert.equal(lastPc().localDescription, null);
  open();
  await relayed;
  assert.deepEqual(await kinds(h, 2), ["commit", "answer"]);
});

test("a recipient built with a relay the sender didn't allow answers on a connection without it, for good", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  resetFake(RECIPIENT_FP);
  const adds: number[] = [];
  const h = await harness("r", undefined, relayServers, true, true, {
    relayFromStart: true,
    onRelayAdded: () => adds.push(1),
    onStalled: () => true,
  });
  const withRelay = lastPc();
  assert.deepEqual(withRelay.config.iceServers, relayServers);
  // A candidate that came before the offer goes to the connection that answers it.
  await h.relay(ice(candidate.usernameFragment));
  await h.relay({
    kind: "offer",
    sdp: sdpWith(SENDER_FP, candidate.usernameFragment) + relayLine(false),
    check: false,
  });
  const pc = lastPc();
  assert.notEqual(pc, withRelay);
  assert.deepEqual([withRelay.localDescription, withRelay.remoteDescription], [null, null]);
  assert.deepEqual(
    [withRelay.connectionState, withRelay.onconnectionstatechange],
    ["closed", null],
  );
  assert.equal(pc.certificate, withRelay.certificate, "the commit still holds");
  assert.deepEqual(pc.config.iceServers, stunServers);
  assert.equal(pc.added.length, 1);
  assert.deepEqual(await kinds(h, 2), ["commit", "answer"]);

  await pass(t, RELAY_FALLBACK_MS);
  assert.deepEqual(h.stalls, [1], "it stalls as without TURN");
  await h.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s2") });
  setState(pc, "connected");
  openChannel(pc);
  setState(pc, "disconnected");
  await rejoin(h);
  assert.equal(lastPc(), pc);
  assert.deepEqual(pc.configured, [[{ urls: [stun] }]], "a recovery gets STUN only");
  assert.deepEqual(adds, []);
  assert.deepEqual(h.closes, []);
});

test("a recipient that hadn't added a relay the sender didn't allow goes on without it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  resetFake(RECIPIENT_FP);
  const adds: number[] = [];
  const h = await harness("r", undefined, relayServers, true, true, {
    onRelayAdded: () => adds.push(1),
  });
  const pc = lastPc();
  await h.relay({ kind: "offer", sdp: sdpWith(SENDER_FP, "s1") + relayLine(false), check: false });
  assert.equal(lastPc(), pc);
  assert.deepEqual(await kinds(h, 2), ["commit", "answer"]);
  await h.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s2") });
  assert.deepEqual(adds, []);
  assert.deepEqual(lastPc().configured, []);
  await pass(t, RELAY_FALLBACK_MS);
  assert.deepEqual(h.stalls, [1], "it stalls as without TURN, so the sender can be asked");
});

test("a recipient starts with the relay only when the offer allows it, not when it says nothing", async () => {
  for (const [sdp, takes] of [
    [allowingSdp, true],
    [sdpWith(SENDER_FP, "s1"), false],
  ] as const) {
    resetFake(RECIPIENT_FP);
    let adds = 0;
    const h = await harness("r", undefined, relayServers, true, true, {
      relayFromStart: true,
      onRelayAdded: () => adds++,
    });
    assert.equal(adds, 0, "not before the offer allowed it");
    await h.relay({ kind: "offer", sdp, check: false });
    assert.deepEqual(await kinds(h, 2), ["commit", "answer"]);
    assert.equal(adds, takes ? 1 : 0);
    assert.deepEqual(lastPc().config.iceServers, takes ? relayServers : stunServers);
    assert.deepEqual(h.closes, []);
  }
});

test("a recipient that started with the relay answers a restart-offer without adding it again", async () => {
  resetFake(RECIPIENT_FP);
  let adds = 0;
  const h = await harness("r", undefined, relayServers, true, true, {
    relayFromStart: true,
    onRelayAdded: () => adds++,
  });
  await h.relay({ kind: "offer", sdp: allowingSdp, check: false });
  await h.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s2") });
  assert.deepEqual(await kinds(h, 3), ["commit", "answer", "restart-answer"]);
  assert.equal(lastPc().remoteDescription?.sdp, sdpWith(SENDER_FP, "s2"));
  assert.deepEqual(lastPc().configured, []);
  assert.equal(adds, 1);
  assert.deepEqual(h.stalls, []);
  assert.deepEqual(h.closes, []);
});

test("with TURN, a failed ICE before the channel opens is not final, before or after the restart", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const recipient = await answeredRecipient();
  setState(recipient.pc, "failed");
  await recipient.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s2") });
  assert.deepEqual(await kinds(recipient, 3), ["commit", "answer", "restart-answer"]);
  setState(recipient.pc, "failed");
  assert.deepEqual(recipient.closes, []);

  const sender = await answeredSender();
  setState(sender.pc, "failed");
  t.mock.timers.tick(RELAY_FALLBACK_MS);
  assert.deepEqual(await kinds(sender, 2), ["offer", "restart-offer"]);
  setState(sender.pc, "failed");
  assert.deepEqual(sender.closes, []);
});

test("a connection that fails with ICE connected closes the peer at once, with TURN or without", async () => {
  for (const side of ["s", "r"] as const) {
    for (const servers of [undefined, stunServers]) {
      const h = await answeredSides[side](servers);
      h.pc.iceConnectionState = "connected";
      setState(h.pc, "failed");
      assert.deepEqual(h.closes, [{ reason: "connection-failed", detail: undefined }], side);
      assert.deepEqual(h.stalls, [], side);
    }
  }
});

test("connected says whether the connection is up, DTLS included", async () => {
  const h = await answeredRecipient();
  assert.equal(h.peer.connected, false);
  setState(h.pc, "connected");
  assert.equal(h.peer.connected, true);
});

test("without TURN, a failed ICE before the channel opens closes the peer at its stall, or at once after it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const closed = [{ reason: "connection-failed", detail: undefined }];
  for (const side of ["s", "r"] as const) {
    const h = await answeredSides[side](stunServers);
    setState(h.pc, "failed");
    t.mock.timers.tick(RELAY_FALLBACK_MS - 1);
    assert.deepEqual([h.stalls, h.closes], [[], []], side);
    await pass(t, 1);
    assert.deepEqual([h.stalls, h.closes], [[1], closed], side);

    const late = await answeredSides[side](stunServers);
    await pass(t, RELAY_FALLBACK_MS);
    assert.deepEqual([late.stalls, late.closes], [[1], []], side);
    setState(late.pc, "failed");
    assert.deepEqual([late.stalls, late.closes], [[1], closed], side);
  }
});

test("without TURN, a path that comes back before the stall is due doesn't stall", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const side of ["s", "r"] as const) {
    const h = await answeredSides[side](stunServers);
    setState(h.pc, "failed");
    pathUp(h.pc, "connected");
    setState(h.pc, "connected");
    t.mock.timers.tick(RELAY_FALLBACK_MS);
    assert.deepEqual([h.stalls, h.closes], [[], []], side);
  }
});

test("without TURN, a path that drops before its channel opened stalls once, after the 3 s", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const side of ["s", "r"] as const) {
    const h = await answeredSides[side](stunServers);
    const down = pathUp(h.pc, "connected");
    t.mock.timers.tick(RELAY_FALLBACK_MS);
    assert.deepEqual(h.stalls, [], side);
    down();
    setState(h.pc, "disconnected");
    setState(h.pc, "disconnected");
    assert.deepEqual([h.stalls, h.closes], [[1], []], side);
  }
});

test("the sender adds the relay and restarts ICE once ICE has tried 3 s without it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sender = await answeredSender();
  t.mock.timers.tick(RELAY_FALLBACK_MS - 1);
  await sender.relay(ice("r1"));
  assert.equal(sender.pc.restarts, 0);
  t.mock.timers.tick(1);
  assert.deepEqual(await kinds(sender, 2), ["offer", "restart-offer"]);
  assert.equal(sender.pc.restarts, 1);
  assert.deepEqual(sender.pc.configured, [relayServers]);
  await sender.relay({ kind: "restart-answer", sdp: sdpWith(RECIPIENT_FP, "r2") });
  assert.equal(sender.pc.remoteDescription?.sdp, sdpWith(RECIPIENT_FP, "r2"));
  assert.deepEqual(sender.closes, []);
});

test("each side says when it added the relay, and only when the browser took it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let adds = 0;
  const added = () => adds++;
  const sender = await answeredSender(relayServers, added);
  t.mock.timers.tick(RELAY_FALLBACK_MS);
  assert.deepEqual(await kinds(sender, 2), ["offer", "restart-offer"]);
  assert.equal(adds, 1);

  const refused = await answeredSender(relayServers, added);
  refused.pc.refuseConfiguration = true;
  t.mock.timers.tick(RELAY_FALLBACK_MS);
  await refused.relay(ice("r1"));
  const noTurn = await answeredSender(stunServers, added);
  t.mock.timers.tick(RELAY_FALLBACK_MS);
  await noTurn.relay(ice("r1"));
  assert.equal(adds, 1);

  const recipient = await answeredRecipient(relayServers, added);
  await recipient.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s2") });
  assert.deepEqual(await kinds(recipient, 3), ["commit", "answer", "restart-answer"]);
  assert.equal(adds, 2);
  const stunOnly = await answeredRecipient(stunServers, added);
  await stunOnly.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s2") });
  assert.deepEqual(await kinds(stunOnly, 3), ["commit", "answer", "restart-answer"]);
  assert.equal(adds, 2);
});

test("the sender never restarts without TURN, or once ICE connected", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const [servers, state] of [
    [stunServers, "checking"],
    [relayServers, "connected"],
    [relayServers, "completed"],
  ] as const) {
    const sender = await answeredSender(servers);
    sender.pc.iceConnectionState = state;
    t.mock.timers.tick(RELAY_FALLBACK_MS);
    await sender.relay(ice("r1"));
    assert.equal(sender.pc.restarts, 0, state);
    assert.deepEqual(sender.pc.configured, [], state);
    assert.deepEqual(sender.closes, [], state);
  }
});

test("a browser that refuses the new servers keeps the connection without the relay", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sender = await answeredSender();
  sender.pc.refuseConfiguration = true;
  t.mock.timers.tick(RELAY_FALLBACK_MS);
  await sender.relay(ice("r1"));
  assert.equal(sender.pc.restarts, 0);
  assert.deepEqual(sender.closes, []);
  assert.deepEqual(await kinds(sender, 1), ["offer"]);
});

test("close() stops the relay fallback", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sender = await answeredSender();
  sender.peer.close();
  t.mock.timers.tick(RELAY_FALLBACK_MS);
  assert.deepEqual(await kinds(sender, 1), ["offer"]);
  assert.equal(sender.pc.restarts, 0);
  assert.deepEqual(sender.pc.configured, []);

  const fired = await answeredSender();
  t.mock.timers.tick(RELAY_FALLBACK_MS);
  fired.peer.close();
  assert.deepEqual(await kinds(fired, 1), ["offer"]);
  assert.equal(fired.pc.restarts, 0);
  assert.deepEqual(fired.pc.configured, []);
});

test("the sender does not restart once its channel is open", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sender = await answeredSender();
  (sender.pc.channel as { readyState?: string }).readyState = "open";
  sender.pc.iceConnectionState = "disconnected";
  t.mock.timers.tick(RELAY_FALLBACK_MS);
  await sender.relay(ice("r1"));
  assert.equal(sender.pc.restarts, 0);
  assert.deepEqual(sender.pc.configured, []);
  assert.deepEqual(sender.closes, []);
  assert.deepEqual(await kinds(sender, 1), ["offer"]);
});

test("the sent restart-offer names the first certificate and carries no check flag", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sender = await restartedSender(t);
  const restart = (await sender.signals(2))[1] as { sdp: string; check?: unknown };
  assert.equal("check" in restart, false);
  assert.match(restart.sdp, new RegExp(SENDER_FP.toLowerCase()));
});

test("each side refuses the restart signal meant for the other", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sender = await answeredSender();
  await sender.relay({ kind: "restart-offer", sdp: sdpWith(RECIPIENT_FP, "r2") });
  assert.deepEqual(sender.closes, [{ reason: "bad-signal", detail: "unexpected restart-offer" }]);

  const recipient = await answeredRecipient();
  await recipient.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s2") });
  await recipient.relay({ kind: "restart-answer", sdp: sdpWith(SENDER_FP, "s3") });
  assert.deepEqual(recipient.closes, [
    { reason: "bad-signal", detail: "unexpected restart-answer" },
  ]);
});

/** Brings the path up as `how` and returns the function that takes it down again. */
function pathUp(pc: FakePeerConnection, how: "open" | "connected" | "completed") {
  if (how === "open") {
    if (!pc.channel) {
      // The recipient's channel arrives through ondatachannel.
      pc.channel = Object.assign({ onopen: null }, { label: "fidant", ordered: true, close() {} });
      (pc.ondatachannel as unknown as (e: { channel: object }) => void)({ channel: pc.channel });
    }
    const channel = Object.assign(pc.channel, { readyState: "open" });
    return () => Object.assign(channel, { readyState: "closed" });
  }
  pc.iceConnectionState = how;
  return () => {
    pc.iceConnectionState = "checking";
  };
}

const answeredSides = { s: answeredSender, r: answeredRecipient };

test("a peer without TURN says once that nothing connected 3 s after the answer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const side of ["s", "r"] as const) {
    const h = await answeredSides[side](stunServers);
    t.mock.timers.tick(RELAY_FALLBACK_MS - 1);
    assert.deepEqual(h.stalls, [], side);
    await pass(t, 1);
    assert.deepEqual(h.stalls, [1], side);
    await pass(t, RELAY_FALLBACK_MS);
    assert.deepEqual(h.stalls, [1], side);
    assert.deepEqual(h.closes, [], side);
    assert.equal(h.pc.connectionState, "new", side);
  }
});

/** A pair ICE still checks, with this many of the other side's checks received; undefined as in Firefox. */
const checkedPair = (requestsReceived?: number) =>
  new Map([["P1", { type: "candidate-pair", state: "in-progress", requestsReceived }]]);

test("a peer without TURN that got the other side's checks waits up to 10 s after the answer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const side of ["s", "r"] as const) {
    const h = await answeredSides[side](stunServers);
    FakePeerConnection.stats = checkedPair(1);
    await pass(t, RELAY_FALLBACK_MS);
    await pass(t, SLOW_DIRECT_MS - RELAY_FALLBACK_MS - 1);
    assert.deepEqual(h.stalls, [], side);
    await pass(t, 1);
    assert.deepEqual([h.stalls, h.closes], [[1], []], side);

    const slow = await answeredSides[side](stunServers);
    FakePeerConnection.stats = checkedPair(1);
    await pass(t, RELAY_FALLBACK_MS);
    pathUp(slow.pc, "connected");
    await pass(t, SLOW_DIRECT_MS);
    assert.deepEqual([slow.stalls, slow.closes], [[], []], `${side} connected`);
  }
});

test("a peer without TURN stalls 3 s after the answer when no check arrived or the browser doesn't say", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const received of [0, undefined]) {
    const h = await answeredSender(stunServers);
    FakePeerConnection.stats = checkedPair(received);
    await pass(t, RELAY_FALLBACK_MS);
    assert.deepEqual(h.stalls, [1], `${received}`);
  }
});

test("a slow route that fails or drops while it is given time stalls at once, and once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const [ice, state, closes] of [
    ["failed", "failed", [{ reason: "connection-failed", detail: undefined }]],
    ["disconnected", "disconnected", []],
  ] as const) {
    const h = await answeredSender(stunServers);
    FakePeerConnection.stats = checkedPair(1);
    await pass(t, RELAY_FALLBACK_MS);
    assert.deepEqual(h.stalls, [], state);
    h.pc.iceConnectionState = ice;
    setState(h.pc, state);
    assert.deepEqual([h.stalls, h.closes], [[1], closes], state);
    await pass(t, SLOW_DIRECT_MS);
    assert.deepEqual(h.stalls, [1], state);
  }
});

test("an ICE that failed by the 3 s gets no extra time, though checks had arrived", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const side of ["s", "r"] as const) {
    const h = await answeredSides[side](stunServers);
    FakePeerConnection.stats = checkedPair(1);
    h.pc.iceConnectionState = "failed";
    setState(h.pc, "failed");
    await pass(t, RELAY_FALLBACK_MS);
    const closed = [{ reason: "connection-failed", detail: undefined }];
    assert.deepEqual([h.stalls, h.closes], [[1], closed], side);
  }
});

test("a peer that closes, connects or fails while its stats are read for the stall ends as that says", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const [how, stalls] of [
    ["close", []],
    ["connect", []],
    ["fail", [1]],
  ] as const) {
    const h = await answeredSender(stunServers);
    FakePeerConnection.stats = checkedPair(1);
    let read = () => {};
    FakePeerConnection.statsGate = new Promise((resolve) => {
      read = resolve;
    });
    await pass(t, RELAY_FALLBACK_MS);
    assert.deepEqual(h.stalls, [], how);
    if (how === "close") {
      h.peer.close();
    } else if (how === "connect") {
      pathUp(h.pc, "connected");
    } else {
      h.pc.iceConnectionState = "failed";
      setState(h.pc, "failed");
    }
    read();
    await pass(t, 0);
    await pass(t, SLOW_DIRECT_MS);
    assert.deepEqual(h.stalls, stalls, how);
  }
});

test("a peer holds its stall from the 3 s until it says so, also once ICE connected", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const slow = await answeredSender(stunServers);
  FakePeerConnection.stats = checkedPair(1);
  assert.equal(slow.peer.stallHeld, false);
  await pass(t, RELAY_FALLBACK_MS);
  assert.equal(slow.peer.stallHeld, true);
  const down = pathUp(slow.pc, "connected");
  assert.equal(slow.peer.stallHeld, true, "its channel can still take too long");
  down();
  await pass(t, SLOW_DIRECT_MS - RELAY_FALLBACK_MS);
  assert.deepEqual([slow.stalls, slow.peer.stallHeld], [[1], false]);

  const quick = await answeredSender(stunServers);
  pathUp(quick.pc, "connected");
  await pass(t, RELAY_FALLBACK_MS);
  assert.equal(quick.peer.stallHeld, false, "connected by the 3 s");
});

test("the relay is added 3 s after the answer also on a slow route", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sender = await answeredSender();
  FakePeerConnection.stats = checkedPair(1);
  t.mock.timers.tick(RELAY_FALLBACK_MS);
  assert.deepEqual(await kinds(sender, 2), ["offer", "restart-offer"]);
});

test("a peer given a shorter relay fallback delay stalls or falls back that much sooner", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const side of ["s", "r"] as const) {
    resetFake(side === "s" ? SENDER_FP : RECIPIENT_FP);
    const h = await harness(side, undefined, stunServers, true, true, { relayFallbackMs: 100 });
    if (side === "s") {
      await h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
      await h.signals(1);
      await h.relay({ kind: "answer", sdp: sdpWith(RECIPIENT_FP, "r1") });
    } else {
      await h.relay({ kind: "offer", sdp: allowingSdp, check: false });
      await h.signals(2);
    }
    t.mock.timers.tick(99);
    assert.deepEqual(h.stalls, [], side);
    await pass(t, 1);
    assert.deepEqual(h.stalls, [1], side);
  }
  resetFake(SENDER_FP);
  const h = await harness("s", undefined, relayServers, true, true, { relayFallbackMs: 100 });
  await h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
  await h.signals(1);
  await h.relay({ kind: "answer", sdp: sdpWith(RECIPIENT_FP, "r1") });
  t.mock.timers.tick(99);
  assert.equal(lastPc().restarts, 0);
  t.mock.timers.tick(1);
  assert.deepEqual(await kinds(h, 2), ["offer", "restart-offer"]);
  assert.equal(lastPc().restarts, 1);
});

test("no stall with a TURN URL, a path that is up, or after close()", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const side of ["s", "r"] as const) {
    for (const how of ["turn", "open", "connected", "completed", "close"] as const) {
      const h = await answeredSides[side](how === "turn" ? relayServers : stunServers);
      if (how === "close") {
        h.peer.close();
      } else if (how !== "turn") {
        pathUp(h.pc, how);
      }
      t.mock.timers.tick(RELAY_FALLBACK_MS);
      await h.signals(1);
      assert.deepEqual(h.stalls, [], `${side} ${how}`);
    }
  }
});

test("the recipient ignores a restart-offer once its channel is open or ICE connected", async () => {
  for (const how of ["open", "connected", "completed"] as const) {
    const recipient = await answeredRecipient();
    const down = pathUp(recipient.pc, how);
    await recipient.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s2") });
    down();
    await recipient.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s2") });
    assert.deepEqual(recipient.closes, [], how);
    assert.deepEqual(recipient.pc.configured, [], how);
    assert.equal(recipient.pc.remoteDescription?.sdp, allowingSdp, how);
    assert.deepEqual(await kinds(recipient, 2), ["commit", "answer"], how);
  }
});

test("the sender ignores a restart-answer once its channel is open or ICE connected", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const how of ["open", "connected", "completed"] as const) {
    const sender = await restartedSender(t);
    const down = pathUp(sender.pc, how);
    await sender.relay({ kind: "restart-answer", sdp: sdpWith(RECIPIENT_FP, "r2") });
    down();
    await sender.relay({ kind: "restart-answer", sdp: sdpWith(RECIPIENT_FP, "r2") });
    assert.deepEqual(sender.closes, [], how);
    assert.equal(sender.pc.remoteDescription?.sdp, sdpWith(RECIPIENT_FP, "r1"), how);
  }
});

test("a sender takes one restart-answer, and only after its restart-offer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const early = await answeredSender();
  await early.relay({ kind: "restart-answer", sdp: sdpWith(RECIPIENT_FP, "r2") });
  assert.deepEqual(early.closes, [{ reason: "bad-signal", detail: "unexpected restart-answer" }]);

  const twice = await restartedSender(t);
  await twice.relay({ kind: "restart-answer", sdp: sdpWith(RECIPIENT_FP, "r2") });
  await twice.relay({ kind: "restart-answer", sdp: sdpWith(RECIPIENT_FP, "r3") });
  assert.deepEqual(twice.closes, [{ reason: "bad-signal", detail: "unexpected restart-answer" }]);
});

test("a recipient takes one restart-offer, and only after its answer", async () => {
  resetFake(RECIPIENT_FP);
  const early = await harness("r", undefined, relayServers);
  await early.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s1") });
  assert.deepEqual(early.closes, [{ reason: "bad-signal", detail: "unexpected restart-offer" }]);

  const recipient = await answeredRecipient();
  await recipient.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s2") });
  assert.deepEqual(await kinds(recipient, 3), ["commit", "answer", "restart-answer"]);
  assert.deepEqual(recipient.pc.configured, [relayServers]);
  assert.equal(recipient.pc.restarts, 0);
  assert.equal(recipient.pc.remoteDescription?.sdp, sdpWith(SENDER_FP, "s2"));
  await recipient.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s3") });
  assert.deepEqual(recipient.closes, [
    { reason: "bad-signal", detail: "unexpected restart-offer" },
  ]);

  const noTurn = await answeredRecipient(stunServers);
  await noTurn.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s2") });
  assert.deepEqual(await kinds(noTurn, 3), ["commit", "answer", "restart-answer"]);
  assert.deepEqual(noTurn.pc.configured, []);
});

test("a replayed first offer or answer can't stand in for a restart one", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sender = await restartedSender(t);
  await sender.relay({ kind: "answer", sdp: sdpWith(RECIPIENT_FP, "r2") });
  assert.deepEqual(sender.closes, [{ reason: "bad-signal", detail: "unexpected answer" }]);

  const recipient = await answeredRecipient();
  await recipient.relay({ kind: "offer", sdp: sdpWith(SENDER_FP, "s2"), check: false });
  assert.deepEqual(recipient.closes, [{ reason: "bad-signal", detail: "unexpected offer" }]);
});

test("a restart must name the same two certificates as the safety number", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const recipient = await answeredRecipient();
  await recipient.relay({ kind: "restart-offer", sdp: sdpWith(OTHER_FP, "s2") });
  assert.deepEqual(recipient.closes, [
    { reason: "bad-signal", detail: "the restart names another certificate" },
  ]);
  assert.equal(recipient.pc.remoteDescription?.sdp, allowingSdp);
  assert.deepEqual(recipient.pc.configured, []);

  const sender = await restartedSender(t);
  await sender.relay({ kind: "restart-answer", sdp: sdpWith(OTHER_FP, "r2") });
  assert.deepEqual(sender.closes, [
    { reason: "bad-signal", detail: "the restart names another certificate" },
  ]);
  assert.equal(sender.pc.remoteDescription?.sdp, sdpWith(RECIPIENT_FP, "r1"));

  const own = await answeredSender();
  FakePeerConnection.localFingerprint = OTHER_FP;
  t.mock.timers.tick(RELAY_FALLBACK_MS);
  await own.relay(ice("r1"));
  assert.deepEqual(own.closes, [
    { reason: "setup-failed", detail: "the restart offer names another certificate" },
  ]);
  assert.deepEqual(await kinds(own, 1), ["offer"]);
  resetFake();
});

test("drops candidates for another ICE username fragment, queued ones too", async () => {
  resetFake(RECIPIENT_FP);
  const recipient = await harness("r", undefined, relayServers);
  await recipient.relay(ice("s0"));
  await recipient.relay(ice("s1"));
  await recipient.relay({ kind: "offer", sdp: allowingSdp, check: false });
  await recipient.relay(ice(null));
  await recipient.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s2") });
  await recipient.relay(ice("s1"));
  await recipient.relay(ice("s2"));
  const added = lastPc().added as { usernameFragment: string | null }[];
  assert.deepEqual(
    added.map((c) => c.usernameFragment),
    ["s1", null, "s2"],
  );
  assert.deepEqual(recipient.closes, []);
});

const newer = versionMarker(FRAME_VERSION + 1);
const older = versionMarker(FRAME_VERSION - 1);
const recipientCommit = async () => ({
  kind: "commit",
  hash: await commitFingerprint(RECIPIENT_FP),
});

test("a marker for this version still connects", async () => {
  const marker = versionMarker(FRAME_VERSION);
  resetFake(SENDER_FP);
  const sender = await harness("s", undefined, [], true, false);
  await sender.relay(marker);
  await sender.relay(await recipientCommit());
  await sender.relay({ kind: "answer", sdp: sdpWith(RECIPIENT_FP, "r1") });
  assert.deepEqual(await kinds(sender, 1), ["offer"]);
  assert.deepEqual(sender.closes, []);
  assert.deepEqual(lastPc().added, []);

  resetFake(RECIPIENT_FP);
  const recipient = await harness("r", undefined, [], true, false);
  await recipient.relay(marker);
  await recipient.relay({ kind: "offer", sdp: allowingSdp, check: false });
  assert.deepEqual(await kinds(recipient, 2), ["commit", "answer"]);
  assert.deepEqual(recipient.closes, []);
  assert.deepEqual(lastPc().added, []);
});

test("a page without a marker counts as older, so neither side connects to it", async () => {
  assert.ok(UNMARKED_VERSION < FRAME_VERSION);
  resetFake(SENDER_FP);
  const sender = await harness("s", undefined, [], true, false);
  await sender.relay(await recipientCommit());
  assert.deepEqual(
    sender.closes.map((c) => c.reason),
    ["peer-outdated"],
  );
  assert.deepEqual(await sender.signals(), []);
  assert.equal(lastPc().localDescription, null);

  resetFake(RECIPIENT_FP);
  const recipient = await harness("r", undefined, [], true, false);
  await recipient.relay({ kind: "offer", sdp: allowingSdp, check: false });
  assert.deepEqual(
    recipient.closes.map((c) => c.reason),
    ["peer-outdated"],
  );
  assert.equal(recipient.peer.answered, false);
  assert.equal(lastPc().remoteDescription, null);
});

test("a second marker, or one after the commit or the offer, reaches no addIceCandidate and closes nothing", async () => {
  for (const late of [newer, older]) {
    for (const sequence of [
      [late, await recipientCommit(), late],
      [await recipientCommit(), late],
    ]) {
      resetFake(SENDER_FP);
      const sender = await harness("s");
      for (const payload of sequence) {
        await sender.relay(payload);
      }
      await sender.relay({ kind: "answer", sdp: sdpWith(RECIPIENT_FP, "r1") });
      await sender.relay(late);
      assert.deepEqual(sender.closes, []);
      assert.deepEqual(lastPc().added, []);
      assert.deepEqual(await kinds(sender, 1), ["offer"]);
    }

    for (const before of [[late], []]) {
      resetFake(RECIPIENT_FP);
      const recipient = await harness("r");
      for (const payload of before) {
        await recipient.relay(payload);
      }
      await recipient.relay({ kind: "offer", sdp: allowingSdp, check: false });
      await recipient.relay(late);
      assert.deepEqual(recipient.closes, []);
      assert.deepEqual(lastPc().added, []);
      assert.deepEqual(await kinds(recipient, 2), ["commit", "answer"]);
    }
  }
});

/** Relays a mismatching marker while the peer's own first seals are held, then lets them finish. */
async function mismatched(t: TestContext, side: "s" | "r", marker: unknown) {
  const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
  const released = Promise.withResolvers<void>();
  let held = true;
  const sealing = t.mock.method(
    crypto.subtle,
    "encrypt",
    async (...args: Parameters<SubtleCrypto["encrypt"]>) => {
      if (held) {
        await released.promise;
      }
      return encrypt(...args);
    },
  );
  const h = await harness(side, undefined, [], false);
  held = false;
  const handled = h.relay(marker);
  await new Promise((resolve) => realSetTimeout(resolve, 100));
  released.resolve();
  await handled;
  sealing.mock.restore();
  return h;
}

test("a sender makes no offer for a recipient of another version, once its own marker went out", async (t) => {
  for (const [marker, reason] of [
    [newer, "outdated"],
    [older, "peer-outdated"],
  ] as const) {
    resetFake(SENDER_FP);
    const sender = await mismatched(t, "s", marker);
    await sender.relay(await recipientCommit());
    assert.deepEqual(
      sender.closes.map((c) => c.reason),
      [reason],
    );
    assert.deepEqual(await sender.signals(), []);
    assert.equal(lastPc().localDescription, null);
  }
});

test("a recipient makes no answer for a sender of another version, once its marker and commit went out", async (t) => {
  for (const [marker, reason] of [
    [newer, "outdated"],
    [older, "peer-outdated"],
  ] as const) {
    resetFake(RECIPIENT_FP);
    const recipient = await mismatched(t, "r", marker);
    assert.deepEqual(
      recipient.closes.map((c) => c.reason),
      [reason],
    );
    await recipient.relay({ kind: "offer", sdp: allowingSdp, check: false });
    assert.equal(recipient.peer.answered, false);
    assert.equal(lastPc().remoteDescription, null);
    assert.deepEqual(await recipient.signals(1), [await recipientCommit()]);
  }
});

const freshServers: RTCIceServer[] = [
  { urls: [stun, "turn:turn.example:3478?transport=udp"], username: "u2", credential: "c2" },
];

/** Opens the data channel, as the browser does once the connection is up. */
function openChannel(pc: FakePeerConnection) {
  pathUp(pc, "open");
  pc.channel?.onopen?.();
}

function setState(pc: FakePeerConnection, state: string) {
  pc.connectionState = state;
  (pc.onconnectionstatechange as unknown as () => void)();
}

type Harness = Awaited<ReturnType<typeof harness>>;

/** Calls rejoined and waits until the peer has handled it, behind a candidate it drops. */
async function rejoin(h: Harness, servers: RTCIceServer[] = freshServers) {
  h.peer.rejoined(servers);
  await h.relay(ice("other"));
}

/**
 * An open sender, or an open recipient that counts its onStalled calls and collects its onPath
 * values. `joins` is what the recipient's onStalled returns, `allowed` the sender's word on our relay.
 */
async function openPeer(
  side: "s" | "r",
  servers = relayServers,
  joins?: boolean,
  allowed = true,
  stats = statsWith("host", "host"),
) {
  resetFake(side === "s" ? SENDER_FP : RECIPIENT_FP);
  FakePeerConnection.stats = stats;
  const seen = { stalled: 0, disconnected: 0, paths: [] as (string | undefined)[] };
  const h = await harness(side, undefined, servers, true, true, {
    ...(side === "r"
      ? {
          onStalled: () => {
            seen.stalled++;
            return joins;
          },
        }
      : {
          onDisconnected: () => {
            seen.disconnected++;
          },
        }),
    relayAllowed: allowed,
    onPath: (path) => seen.paths.push(path),
  });
  if (side === "s") {
    await h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
    await h.relay({ kind: "answer", sdp: sdpWith(RECIPIENT_FP, "r1") });
  } else {
    const sdp = sdpWith(SENDER_FP, "s1") + relayLine(allowed);
    await h.relay({ kind: "offer", sdp, check: false });
  }
  const pc = lastPc();
  setState(pc, "connected");
  openChannel(pc);
  return { ...h, pc, seen };
}

test("a rejoined sender restarts ICE with the new STUN URLs, each time it is asked", async (t) => {
  // A rejoined starts the deadline.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sender = await openPeer("s");
  for (const round of [1, 2, 3]) {
    await rejoin(sender);
    assert.equal(sender.pc.restarts, round);
    assert.deepEqual(sender.pc.configured.at(-1), [{ urls: [stun] }]);
    const sent = (await sender.signals(1 + round)) as Array<{ kind: string; sdp: string }>;
    assert.equal(sent.at(-1)?.kind, "restart-offer");
    assert.match(sent.at(-1)?.sdp ?? "", new RegExp(SENDER_FP.toLowerCase()));
    const answer = sdpWith(RECIPIENT_FP, `r${round + 1}`);
    await sender.relay({ kind: "restart-answer", sdp: answer });
    assert.equal(sender.pc.remoteDescription?.sdp, answer);
    // A second answer to the same offer finds no offer waiting.
    await sender.relay({ kind: "restart-answer", sdp: sdpWith(RECIPIENT_FP, "replay") });
    assert.equal(sender.pc.remoteDescription?.sdp, answer);
  }
  assert.deepEqual(sender.closes, []);
});

test("rejoined does nothing before the channel opened", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sender = await answeredSender(stunServers);
  await rejoin(sender);
  assert.equal(sender.pc.restarts, 0);
  assert.deepEqual(sender.pc.configured, []);
  assert.deepEqual(await kinds(sender, 1), ["offer"]);
  // No deadline runs, and the fallback's rules still hold.
  setState(sender.pc, "failed");
  await pass(t, RELAY_FALLBACK_MS);
  assert.deepEqual(sender.closes, [{ reason: "connection-failed", detail: undefined }]);

  const early = await answeredSender(stunServers);
  await rejoin(early);
  await early.relay({ kind: "restart-answer", sdp: sdpWith(RECIPIENT_FP, "r2") });
  assert.deepEqual(early.closes, [{ reason: "bad-signal", detail: "unexpected restart-answer" }]);
});

test("a recovery uses TURN only on a connection that had added the relay", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const answerFirst of [true, false]) {
    // The fallback's restart-offer is answered, or crosses the channel opening and is left unanswered.
    const sender = await restartedSender(t);
    if (answerFirst) {
      await sender.relay({ kind: "restart-answer", sdp: sdpWith(RECIPIENT_FP, "r2") });
    }
    setState(sender.pc, "connected");
    openChannel(sender.pc);
    if (!answerFirst) {
      await sender.relay({ kind: "restart-answer", sdp: sdpWith(RECIPIENT_FP, "late") });
      assert.equal(sender.pc.signalingState, "have-local-offer");
    }
    await rejoin(sender);
    assert.deepEqual(sender.pc.configured, [relayServers, freshServers], String(answerFirst));
    assert.deepEqual(await kinds(sender, 3), ["offer", "restart-offer", "restart-offer"]);
    await sender.relay({ kind: "restart-answer", sdp: sdpWith(RECIPIENT_FP, "r3") });
    assert.equal(sender.pc.remoteDescription?.sdp, sdpWith(RECIPIENT_FP, "r3"));
    assert.deepEqual(sender.closes, [], String(answerFirst));
  }

  const recipient = await answeredRecipient();
  await recipient.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s2") });
  openChannel(recipient.pc);
  setState(recipient.pc, "disconnected");
  await rejoin(recipient);
  // Without onStalled the recipient never asked, so its servers stay.
  assert.deepEqual(recipient.pc.configured, [relayServers]);
});

test("a rejoined sender whose browser refuses the new servers restarts with the old ones", async (t) => {
  // A rejoined starts the deadline.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sender = await openPeer("s");
  sender.pc.refuseConfiguration = true;
  await rejoin(sender);
  assert.equal(sender.pc.restarts, 1);
  assert.deepEqual(await kinds(sender, 2), ["offer", "restart-offer"]);
  assert.deepEqual(sender.closes, []);
});

test("a rejoined sender refuses a restart-answer with another certificate", async (t) => {
  // A rejoined starts the deadline.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sender = await openPeer("s");
  await rejoin(sender);
  await sender.relay({ kind: "restart-answer", sdp: sdpWith(OTHER_FP, "r2") });
  assert.deepEqual(sender.closes, [
    { reason: "bad-signal", detail: "the restart names another certificate" },
  ]);
  assert.equal(sender.pc.remoteDescription?.sdp, sdpWith(RECIPIENT_FP, "r1"));
});

test("the recipient asks on each drop after its channel opened, and the sender never", async () => {
  resetFake(RECIPIENT_FP);
  let stalled = 0;
  const before = await harness("r", undefined, [], true, true, {
    onStalled: () => {
      stalled++;
    },
  });
  await before.relay({ kind: "offer", sdp: allowingSdp, check: false });
  setState(lastPc(), "disconnected");
  assert.equal(stalled, 0);

  const recipient = await openPeer("r");
  setState(recipient.pc, "disconnected");
  assert.equal(recipient.seen.stalled, 1);
  setState(recipient.pc, "connected");
  setState(recipient.pc, "disconnected");
  assert.equal(recipient.seen.stalled, 2);
  assert.deepEqual(recipient.closes, []);

  resetFake(SENDER_FP);
  const sender = await harness("s", undefined, [], true, true, {
    onStalled: () => {
      stalled++;
    },
  });
  await sender.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
  await sender.relay({ kind: "answer", sdp: sdpWith(RECIPIENT_FP, "r1") });
  openChannel(lastPc());
  setState(lastPc(), "disconnected");
  assert.equal(stalled, 0);
});

test("the sender says when its open connection goes disconnected, and only then", async () => {
  resetFake(SENDER_FP);
  let disconnected = 0;
  const sender = await harness("s", undefined, [], true, true, {
    onDisconnected: () => disconnected++,
  });
  await sender.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
  await sender.relay({ kind: "answer", sdp: sdpWith(RECIPIENT_FP, "r1") });
  const pc = lastPc();
  setState(pc, "disconnected");
  assert.equal(disconnected, 0, "not before the channel opened");
  setState(pc, "connected");
  openChannel(pc);
  setState(pc, "disconnected");
  assert.equal(disconnected, 1);
  setState(pc, "connected");
  setState(pc, "disconnected");
  assert.equal(disconnected, 2);
  assert.deepEqual(sender.closes, []);

  resetFake(RECIPIENT_FP);
  const recipient = await harness("r", undefined, [], true, true, {
    onDisconnected: () => disconnected++,
  });
  await recipient.relay({ kind: "offer", sdp: allowingSdp, check: false });
  setState(lastPc(), "connected");
  openChannel(lastPc());
  setState(lastPc(), "disconnected");
  assert.equal(disconnected, 2, "never on the recipient");
});

test("a recipient that has asked answers every restart-offer, with the new STUN URLs only", async (t) => {
  // A rejoined starts the deadline.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const recipient = await openPeer("r");
  // Before it asks, a restart-offer and a rejoined change nothing.
  await recipient.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s2") });
  await rejoin(recipient);
  await recipient.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s2") });
  assert.equal(recipient.pc.remoteDescription?.sdp, allowingSdp);
  assert.deepEqual(recipient.pc.configured, []);
  assert.deepEqual(await kinds(recipient, 2), ["commit", "answer"]);

  setState(recipient.pc, "disconnected");
  await rejoin(recipient);
  assert.deepEqual(recipient.pc.configured, [[{ urls: [stun] }]]);
  for (const round of [1, 2, 3]) {
    // Its ICE state doesn't matter once it has asked.
    recipient.pc.iceConnectionState = round === 2 ? "connected" : "disconnected";
    const offer = sdpWith(SENDER_FP, `s${round + 1}`);
    await recipient.relay({ kind: "restart-offer", sdp: offer });
    assert.equal(recipient.pc.remoteDescription?.sdp, offer);
    const sent = await kinds(recipient, 2 + round);
    assert.equal(sent.length, 2 + round);
    assert.equal(sent.at(-1), "restart-answer");
  }
  assert.deepEqual(recipient.pc.configured, [[{ urls: [stun] }]]);
  assert.equal(recipient.pc.restarts, 0);
  assert.deepEqual(recipient.closes, []);

  await recipient.relay({ kind: "restart-offer", sdp: sdpWith(OTHER_FP, "s9") });
  assert.deepEqual(recipient.closes, [
    { reason: "bad-signal", detail: "the restart names another certificate" },
  ]);
  assert.equal(recipient.pc.remoteDescription?.sdp, sdpWith(SENDER_FP, "s4"));
});

test("a recipient that took the fallback's restart-offer still answers a recovery's", async (t) => {
  // A rejoined starts the deadline.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  resetFake(RECIPIENT_FP);
  let stalled = 0;
  const recipient = await harness("r", undefined, relayServers, true, true, {
    onStalled: () => {
      stalled++;
    },
  });
  await recipient.relay({ kind: "offer", sdp: allowingSdp, check: false });
  await recipient.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s2") });
  const pc = lastPc();
  setState(pc, "connected");
  openChannel(pc);
  setState(pc, "disconnected");
  assert.equal(stalled, 1);
  setState(pc, "failed");
  assert.equal(stalled, 1, "failed after disconnected with no deadline closes without asking");
  assert.deepEqual(recipient.closes, [{ reason: "connection-failed", detail: undefined }]);

  resetFake(RECIPIENT_FP);
  const again = await harness("r", undefined, relayServers, true, true, {
    onStalled: () => {
      stalled++;
    },
  });
  await again.relay({ kind: "offer", sdp: allowingSdp, check: false });
  await again.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s2") });
  const next = lastPc();
  setState(next, "connected");
  openChannel(next);
  setState(next, "disconnected");
  assert.equal(stalled, 2);
  await rejoin(again);
  // This connection had added the relay, so it takes the new TURN servers.
  assert.deepEqual(next.configured, [relayServers, freshServers]);
  await again.relay({ kind: "restart-offer", sdp: sdpWith(SENDER_FP, "s3") });
  assert.equal(next.remoteDescription?.sdp, sdpWith(SENDER_FP, "s3"));
  assert.deepEqual(next.configured, [relayServers, freshServers]);
  assert.deepEqual(again.closes, []);
});

test("a recovery on a recipient that started with the relay keeps TURN", async (t) => {
  // A rejoined starts the deadline.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  resetFake(RECIPIENT_FP);
  const h = await harness("r", undefined, relayServers, true, true, {
    relayFromStart: true,
    onStalled: () => true,
  });
  await h.relay({ kind: "offer", sdp: allowingSdp, check: false });
  const pc = lastPc();
  setState(pc, "connected");
  openChannel(pc);
  setState(pc, "disconnected");
  await rejoin(h);
  assert.deepEqual(pc.configured, [freshServers]);
  assert.deepEqual(h.closes, []);
});

test("a second rejoined before the answer makes no second offer, and the answer is applied", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sender = await openPeer("s");
  await rejoin(sender);
  await rejoin(sender);
  // One restart, one offer: a second would change the credentials the answer was made for.
  assert.equal(sender.pc.restarts, 1);
  assert.deepEqual(await kinds(sender, 2), ["offer", "restart-offer"]);
  const answer = sdpWith(RECIPIENT_FP, "r2");
  await sender.relay({ kind: "restart-answer", sdp: answer });
  assert.equal(sender.pc.signalingState, "stable");
  assert.equal(sender.pc.remoteDescription?.sdp, answer);
  // The next drop gets its own offer.
  setState(sender.pc, "connected");
  await rejoin(sender);
  assert.equal(sender.pc.restarts, 2);
  assert.deepEqual(sender.closes, []);
});

test("connected while the recovery's offer waits keeps it waiting, so a second drop makes no second offer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sender = await openPeer("s");
  setState(sender.pc, "disconnected");
  await rejoin(sender);
  assert.equal(sender.pc.signalingState, "have-local-offer");
  // The old route comes back before the answer, then drops again.
  setState(sender.pc, "connected");
  setState(sender.pc, "disconnected");
  await rejoin(sender);
  assert.equal(sender.pc.restarts, 1);
  assert.deepEqual(await kinds(sender, 2), ["offer", "restart-offer"]);
  const answer = sdpWith(RECIPIENT_FP, "r2");
  await sender.relay({ kind: "restart-answer", sdp: answer });
  assert.equal(sender.pc.remoteDescription?.sdp, answer);
  assert.equal(sender.pc.signalingState, "stable");
  assert.deepEqual(sender.closes, []);

  // The same while the browser is still making the offer, before it leaves "stable".
  const early = await openPeer("s");
  const make = early.pc.setLocalDescription.bind(early.pc);
  early.pc.setLocalDescription = async () => {
    setState(early.pc, "connected");
    await make();
  };
  setState(early.pc, "disconnected");
  await rejoin(early);
  setState(early.pc, "disconnected");
  await rejoin(early);
  assert.equal(early.pc.restarts, 1);
});

test("a deadline started while connected starts again in full when the connection drops", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const side of ["s", "r"] as const) {
    const h = await openPeer(side);
    // The recipient's drop healed before the joined came; the sender never noticed one.
    setState(h.pc, "disconnected");
    setState(h.pc, "connected");
    await rejoin(h);
    t.mock.timers.tick(RECOVERY_TIMEOUT_MS / 2);
    // A real drop, inside the first deadline.
    setState(h.pc, "disconnected");
    await rejoin(h);
    setState(h.pc, "failed");
    t.mock.timers.tick(RECOVERY_TIMEOUT_MS - 1);
    assert.deepEqual(h.closes, [], side);
    t.mock.timers.tick(1);
    assert.deepEqual(h.closes, [{ reason: "connection-failed", detail: undefined }], side);
  }
});

test("a path read that a newer one overtook reports nothing stale", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  resetFake(SENDER_FP);
  const paths: (string | undefined)[] = [];
  const h = await harness("s", undefined, relayServers, true, true, {
    onPath: (path) => paths.push(path),
  });
  await h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
  await h.relay({ kind: "answer", sdp: sdpWith(RECIPIENT_FP, "r1") });
  const pc = lastPc();
  const settle = () => new Promise((resolve) => realSetTimeout(resolve, 10));
  // The open's read and a connected's read both see "stun" and wait to read again.
  FakePeerConnection.stats = statsWith("srflx", "host");
  setState(pc, "connected");
  openChannel(pc);
  setState(pc, "disconnected");
  setState(pc, "connected");
  await settle();
  // A newer connected reads "relay" at once.
  FakePeerConnection.stats = statsWith("relay", "host");
  setState(pc, "disconnected");
  setState(pc, "connected");
  await settle();
  assert.deepEqual(paths, ["relay"]);
  // The older reads now read "direct", too late.
  FakePeerConnection.stats = statsWith("host", "host");
  t.mock.timers.tick(1000);
  await settle();
  assert.deepEqual(paths, ["relay"]);
  assert.equal(await h.opens[0]?.path, "relay");
});

test("a path that can't be read is read once more, then stays unknown", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const reads of ["no pair", "a rejection"] as const) {
    for (const later of [undefined, "relay"] as const) {
      const h = await openPeer("s");
      assert.equal(await h.opens[0]?.path, "direct");
      h.pc.getStats = async () => {
        if (reads === "a rejection") {
          throw new DOMException("gone", "InvalidStateError");
        }
        return new Map();
      };
      setState(h.pc, "disconnected");
      setState(h.pc, "connected");
      await pass(t, 0);
      assert.deepEqual(h.seen.paths, [], "not told before the second read");
      if (later) {
        h.pc.getStats = async () => statsWith("host", later);
      }
      await pass(t, 1000);
      assert.deepEqual(h.seen.paths, [later], reads);
      h.peer.close();
    }
  }
});

test("an unsignaled peer-reflexive remote is direct only when the sealed offer rules the relay out", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const side of ["s", "r"] as const) {
    for (const allowed of [true, false]) {
      for (const then of ["the same", "closed", "unreadable"] as const) {
        const unsignaled = prflxAt({ address: "" });
        const h = await openPeer(side, relayServers, undefined, allowed, unsignaled);
        await pass(t, 0);
        if (then === "closed") {
          h.peer.close();
        } else if (then === "unreadable") {
          FakePeerConnection.stats = new Map();
        }
        await pass(t, 1000);
        const expected = allowed ? undefined : "stun";
        assert.equal(await h.opens[0]?.path, expected, `${side}, then ${then}`);
        h.peer.close();
      }
    }
  }
});

test("an offer that says nothing on the relay leaves an unsignaled peer-reflexive remote unnamed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  resetFake(RECIPIENT_FP);
  FakePeerConnection.stats = prflxAt({ address: "" });
  const h = await harness("r", undefined, relayServers);
  await h.relay({ kind: "offer", sdp: sdpWith(SENDER_FP, "s1"), check: false });
  setState(lastPc(), "connected");
  openChannel(lastPc());
  await pass(t, 0);
  await pass(t, 1000);
  assert.equal(await h.opens[0]?.path, undefined);
  h.peer.close();
});

test("a signaled route that turns unsignaled within a second is unknown, unless the relay is refused", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const allowed of [true, false]) {
    const h = await openPeer("s", relayServers, undefined, allowed, statsWith("srflx", "host"));
    await pass(t, 0);
    FakePeerConnection.stats = prflxAt({ address: "" });
    await pass(t, 1000);
    assert.equal(await h.opens[0]?.path, allowed ? undefined : "stun");
    h.peer.close();
  }
});

test("several pair changes within one second report the newest path once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await openPeer("s");
  const change = async (stats: Map<string, object>) => {
    FakePeerConnection.stats = stats;
    h.pc.ice.dispatchEvent(new Event("selectedcandidatepairchange"));
    await pass(t, PAIR_SETTLE_MS);
  };
  await change(statsWith("srflx", "srflx"));
  await change(new Map());
  await change(statsWith("host", "relay"));
  await pass(t, 2000);
  assert.deepEqual(h.seen.paths, ["relay"]);
});

test("a pair that changes while connected reports the new path, on both sides", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const side of ["s", "r"] as const) {
    const h = await openPeer(side);
    assert.equal(await h.opens[0]?.path, "direct");
    FakePeerConnection.stats = statsWith("host", "relay");
    h.pc.ice.dispatchEvent(new Event("selectedcandidatepairchange"));
    await pass(t, PAIR_SETTLE_MS - 1);
    assert.deepEqual(h.seen.paths, [], "Chromium may still answer from its cache");
    await pass(t, 1);
    assert.deepEqual(h.seen.paths, ["relay"], side);

    // While the connection is down, "connected" reads the path instead.
    setState(h.pc, "disconnected");
    h.pc.ice.dispatchEvent(new Event("selectedcandidatepairchange"));
    await pass(t, PAIR_SETTLE_MS);
    assert.deepEqual(h.seen.paths, ["relay"], side);

    h.peer.close();
    h.pc.ice.dispatchEvent(new Event("selectedcandidatepairchange"));
    await pass(t, PAIR_SETTLE_MS);
    assert.deepEqual(h.seen.paths, ["relay"], side);
  }
});

test("currentPath reads the path at once, and reports nothing", async () => {
  const h = await openPeer("s");
  for (const [stats, path] of [
    [statsWith("host", "relay"), "relay"],
    [statsWith("srflx", "host"), "stun"],
    [new Map(), undefined],
  ] as const) {
    FakePeerConnection.stats = stats;
    assert.equal(await h.peer.currentPath(), path);
  }
  assert.deepEqual(h.seen.paths, []);
  h.peer.close();
});

test("a remote relay candidate, trickled or in the SDP, turns a peer-reflexive pair into relay", async () => {
  for (const via of ["trickle", "sdp"] as const) {
    resetFake(SENDER_FP);
    const h = await harness("s", undefined, relayServers);
    await h.relay({ kind: "commit", hash: await commitFingerprint(RECIPIENT_FP) });
    const sdp = sdpWith(RECIPIENT_FP, "r1");
    await h.relay({
      kind: "answer",
      sdp: via === "sdp" ? `${sdp}a=${RELAY_LINE}\r\n` : sdp,
    });
    if (via === "trickle") {
      await h.relay({
        kind: "ice",
        candidate: { ...candidate, candidate: RELAY_LINE, usernameFragment: "r1" },
      });
    }
    FakePeerConnection.stats = prflxAt({ address: "203.0.113.7" });
    const pc = lastPc();
    setState(pc, "connected");
    openChannel(pc);
    assert.equal(await h.opens[0]?.path, "relay", via);
  }
});

test("both sides close with connection-failed 30 s after a rejoined that never connects", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const side of ["s", "r"] as const) {
    const h = await openPeer(side);
    setState(h.pc, "disconnected");
    await rejoin(h);
    // The browser's own verdict doesn't end it while the deadline runs, and the recipient asks again.
    setState(h.pc, "failed");
    assert.equal(h.seen.stalled, side === "r" ? 2 : 0);
    t.mock.timers.tick(RECOVERY_TIMEOUT_MS / 2);
    // A second rejoined in the same drop doesn't move the deadline.
    await rejoin(h);
    t.mock.timers.tick(RECOVERY_TIMEOUT_MS / 2 - 1);
    assert.deepEqual(h.closes, [], side);
    t.mock.timers.tick(1);
    assert.deepEqual(h.closes, [{ reason: "connection-failed", detail: undefined }], side);
  }
});

test("failed with no rejoined closes at once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const side of ["s", "r"] as const) {
    const h = await openPeer(side);
    setState(h.pc, "disconnected");
    assert.deepEqual(h.closes, [], side);
    setState(h.pc, "failed");
    assert.deepEqual(h.closes, [{ reason: "connection-failed", detail: undefined }], side);
    assert.equal(h.seen.stalled, side === "r" ? 1 : 0);
  }
});

test("a sender whose open connection goes straight to failed closes at once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sender = await openPeer("s");
  setState(sender.pc, "failed");
  assert.deepEqual(sender.closes, [{ reason: "connection-failed", detail: undefined }]);
  assert.equal(sender.seen.disconnected, 0);
});

test("a recipient whose open connection goes straight to failed asks, and recovers", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const recipient = await openPeer("r");
  setState(recipient.pc, "failed");
  assert.deepEqual(recipient.closes, []);
  assert.equal(recipient.seen.stalled, 1);
  await rejoin(recipient);
  const offer = sdpWith(SENDER_FP, "s2");
  await recipient.relay({ kind: "restart-offer", sdp: offer });
  assert.equal(recipient.pc.remoteDescription?.sdp, offer);
  assert.equal((await kinds(recipient, 3)).at(-1), "restart-answer");
  setState(recipient.pc, "connected");
  await recipient.relay(ice("other"));
  assert.deepEqual(recipient.seen.paths, ["direct"]);
  t.mock.timers.tick(RECOVERY_TIMEOUT_MS * 2);
  assert.deepEqual(recipient.closes, []);
  assert.equal(recipient.seen.stalled, 1);

  // Back at connected, the next straight failed asks again.
  setState(recipient.pc, "failed");
  assert.equal(recipient.seen.stalled, 2);
  assert.deepEqual(recipient.closes, []);
});

test("a straight failed's deadline counts from that failed, and a rejoined doesn't move it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const recipient = await openPeer("r");
  setState(recipient.pc, "failed");
  t.mock.timers.tick(10_000);
  await rejoin(recipient);
  t.mock.timers.tick(RECOVERY_TIMEOUT_MS - 10_000 - 1);
  assert.deepEqual(recipient.closes, []);
  t.mock.timers.tick(1);
  assert.deepEqual(recipient.closes, [{ reason: "connection-failed", detail: undefined }]);
  assert.equal(recipient.seen.stalled, 1);
});

test("a recipient whose page won't join again closes at once on a straight failed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const recipient = await openPeer("r", relayServers, false);
  // The answer counts only on a straight failed.
  setState(recipient.pc, "disconnected");
  setState(recipient.pc, "connected");
  assert.deepEqual(recipient.closes, []);
  setState(recipient.pc, "failed");
  assert.deepEqual(recipient.closes, [{ reason: "connection-failed", detail: undefined }]);
  assert.equal(recipient.seen.stalled, 2);
});

test("a recipient that goes straight to failed before its channel opened closes without asking", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  resetFake(RECIPIENT_FP);
  let stalled = 0;
  const recipient = await harness("r", undefined, [], true, true, {
    onStalled: () => {
      stalled++;
    },
  });
  await recipient.relay({ kind: "offer", sdp: allowingSdp, check: false });
  setState(lastPc(), "connected");
  setState(lastPc(), "failed");
  await pass(t, RELAY_FALLBACK_MS);
  assert.deepEqual(recipient.closes, [{ reason: "connection-failed", detail: undefined }]);
  assert.equal(stalled, 0);
});

test("connected ends the deadline, and the next drop gets its own", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const side of ["s", "r"] as const) {
    const h = await openPeer(side);
    setState(h.pc, "disconnected");
    await rejoin(h);
    t.mock.timers.tick(RECOVERY_TIMEOUT_MS - 1);
    setState(h.pc, "connected");
    await h.relay(ice("other"));
    assert.deepEqual(h.seen.paths, ["direct"], side);
    setState(h.pc, "disconnected");
    t.mock.timers.tick(RECOVERY_TIMEOUT_MS);
    assert.deepEqual(h.closes, [], side);

    await rejoin(h);
    t.mock.timers.tick(RECOVERY_TIMEOUT_MS - 1);
    assert.deepEqual(h.closes, [], side);
    t.mock.timers.tick(1);
    assert.deepEqual(h.closes, [{ reason: "connection-failed", detail: undefined }], side);
  }

  // With the deadline over, failed closes at once again.
  const sender = await openPeer("s");
  await rejoin(sender);
  setState(sender.pc, "connected");
  setState(sender.pc, "failed");
  assert.deepEqual(sender.closes, [{ reason: "connection-failed", detail: undefined }]);
});

test("a deadline that runs out on a connected connection closes nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sender = await openPeer("s");
  await rejoin(sender);
  t.mock.timers.tick(RECOVERY_TIMEOUT_MS);
  assert.deepEqual(sender.closes, []);
  // It is over: failed closes at once.
  setState(sender.pc, "failed");
  assert.deepEqual(sender.closes, [{ reason: "connection-failed", detail: undefined }]);
});

test("no deadline outlives close() or a failure", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const end of ["close", "fail"] as const) {
    const sender = await openPeer("s");
    await rejoin(sender);
    if (end === "close") {
      sender.peer.close();
    } else {
      await sender.relay({ kind: "restart-offer", sdp: sdpWith(RECIPIENT_FP, "r2") });
      assert.equal(sender.closes[0]?.reason, "bad-signal");
    }
    // The deadline reads the state when it runs out; a cleared one never does.
    let reads = 0;
    Object.defineProperty(sender.pc, "connectionState", {
      get() {
        reads++;
        return "disconnected";
      },
    });
    t.mock.timers.tick(RECOVERY_TIMEOUT_MS);
    assert.equal(reads, 0, end);
    assert.equal(sender.closes.length, end === "close" ? 0 : 1);
  }
});

test("only a sender told of closed links hears the closed marker, and anyone else drops it", async () => {
  const told: string[] = [];
  const onLinkClosed = (answer: string) => told.push(answer);
  resetFake(SENDER_FP);
  const sender = await harness("s", undefined, [], true, false, { onLinkClosed });
  // Sealed for another attempt, it proves nothing.
  await sender.relayFrom("B".repeat(22), closedMarker("mark"));
  assert.deepEqual(told, []);

  resetFake(SENDER_FP);
  const closed = await harness("s", undefined, [], true, false, { onLinkClosed });
  await closed.relay(closedMarker("mark"));
  assert.deepEqual(told, ["mark"]);

  // A page from before decision 0236 names nothing.
  resetFake(SENDER_FP);
  const older = await harness("s", undefined, [], true, false, {
    onLinkClosed: (answer) => assert.equal(answer, ""),
  });
  await older.relay({
    kind: "ice",
    candidate: {
      candidate: "",
      sdpMid: null,
      sdpMLineIndex: null,
      usernameFragment: "fidant-closed",
    },
  });
  assert.deepEqual(older.closes, []);

  // A sender from before the marker, or of a send link, goes on as if nothing came.
  resetFake(SENDER_FP);
  const other = await harness("s");
  await other.relay(closedMarker("mark"));
  await other.relay(await recipientCommit());
  assert.deepEqual(await kinds(other, 1), ["offer"]);
  assert.deepEqual(other.closes, []);

  resetFake(RECIPIENT_FP);
  const recipient = await harness("r", undefined, [], true, true, { onLinkClosed });
  await recipient.relay(closedMarker("mark"));
  assert.deepEqual(told, ["mark"]);
  assert.deepEqual(recipient.closes, []);
});
