// A WebRTC connection between the sender and one recipient, signaled through
// the server with every SDP and ICE message sealed by the link's signal key.
//
// Message flow for one link:
//
//   recipient → server   join {link, attempt}
//   server → recipient   joined {link, attempt, iceServers, turn}   (recipient: createRecipientPeer)
//   recipient → sender   relay seal_r(versionMarker(FRAME_VERSION))   each side's first signal
//   recipient → sender   relay seal_r({kind:"commit", hash})   hash = commitFingerprint(its fingerprint)
//   server → sender      joined {link, attempt, iceServers, turn}   (sender: createSenderPeer)
//   sender → recipient   relay seal_s(versionMarker(FRAME_VERSION))
//   sender               waits for the commit, then makes the offer
//   sender → recipient   relay seal_s({kind:"offer", sdp, check})   its last line says whether the sender allows the relay
//   recipient → sender   relay seal_r({kind:"answer", sdp})   its fingerprint must match the commit
//   both directions      relay seal({kind:"ice", candidate})   (trickle; null = end)
//   sender → recipient   relay seal_s({kind:"restart-offer", sdp})   (TURN fallback, at most once; see below)
//   recipient → sender   relay seal_r({kind:"restart-answer", sdp})   both keep the first fingerprints
//   sender ⇄ recipient   data channel "fidant" opens → onOpen(channel, info)
//
// Recovering a dropped route (decision 0031), only after the channel opened:
//
//   recipient            connectionState "disconnected", "failed" straight from
//                        "connected", or "failed" while a deadline runs
//                        → onStalled()   (any other "failed" with none closes, but see below)
//   recipient → server   the same join again   (the page, from onStalled)
//   server → both        joined, with new ICE servers → the page calls rejoined(iceServers)
//   sender → recipient   relay seal_s({kind:"restart-offer", sdp})   after restartIce()
//   recipient → sender   relay seal_r({kind:"restart-answer", sdp})
//   both                 connected again → onPath(path)
//
// ICE can also move to another candidate pair and stay connected, with a restart or without one.
// The ICE transport says so, and the peer reads the path again → onPath(path) (decision 0181).
// The CLI's library doesn't say so.
//
// The sender's connection going "disconnected" after the channel opened only
// calls onDisconnected: its page re-sends `host`, so a dead signaling socket
// surfaces and can take its attempt back (decision 0033).
//
// Until then the restart signals follow the fallback's rules: each is taken at
// most once, and ignored once ICE is connected or the channel is open. From its
// first onStalled the recipient answers every restart-offer, and from its
// first rejoined the sender applies a restart-answer whenever an offer of its
// own waits for one. While a recovery's offer waits, the sender makes no second
// one; only its restart-answer ends that wait. It sends the same offer again at
// a rejoined, and once its own new socket took the attempt back, since the offer
// or its answer may have gone to a socket that died (0256). The recipient's
// answer to a repeat has the ICE credentials of its first one. Both still
// refuse another fingerprint. A recovery uses the TURN URLs of the new servers
// only if this connection had added the relay; otherwise only their STUN URLs.
// A recipient given relayFromStart (an attempt after a grant) builds its
// connection with the TURN servers already, so it counts as having added the
// relay, and a later restart-offer adds nothing. So does a sender's page with TURN servers whose
// browser ends its gathering within FIRST_ADDRESS_MS and names no address, as one that may only
// use a relay does: it makes its offer on a second connection, with them (0209).
// No ICE agent contacts a TURN server before its first local description, so
// nothing is reserved until the offer came. Unless it says the sender allowed the relay, the recipient goes
// on as if `joined` had no TURN URL: a connection built with one is replaced
// first by one without, on the same certificate, since the CLI's can't change (0167).
// The first rejoined of a drop starts a deadline of RECOVERY_TIMEOUT_MS, which
// "connected" ends. A deadline started while the connection was still
// connected starts again in full when the connection next leaves "connected".
// While it runs, the browser's "failed" doesn't close the peer; when it runs
// out and the connection is not connected, the peer closes with
// "connection-failed". Without it, "failed" closes at once, except on a
// recipient whose connection goes straight from "connected" to "failed" (a
// TURN socket that closes, decision 0039): it asks as on "disconnected" and
// starts the deadline itself, so the deadline counts from its own "failed".
// The sender still closes at once there: its other side may be gone.
// Before the channel opened, a peer with TURN servers doesn't close on "failed"
// either: a relay refuses a private address at once, and when that was the only
// candidate pair so far, the browser says "failed" within milliseconds, before
// the sender's restart-offer or the next candidate that would connect (FID-869).
// A peer without TURN servers holds such a "failed" until its stall (onSetupStalled), so the
// sender can be asked for the relay, and closes then. Firefox also closes the sender's unopened
// channel with it: that ends nothing here, but it ends a sender with TURN servers at once (0209).
// If ICE is connected when the stall is due but drops before the channel opens, the peer
// stalls at that drop. The CLI's library reports that drop as "closed". Before the stall is due, its "closed" can also be a DTLS failure, which the
// relay can't mend, so the peer closes at once (decision 0166).
//
// The version marker (peer-signal.ts) is an `ice` signal whose empty candidate has the username
// fragment "fidant-v<FRAME_VERSION>". The sender reads the recipient's before the
// commit and the recipient the sender's before the offer; a page without a marker
// counts as UNMARKED_VERSION. On another version the page makes no offer or
// answer and closes with "outdated" (this page is older) or "peer-outdated".
// Pages from before the check drop the marker like a candidate for another ICE
// username fragment.
//
// Each side makes a fresh DTLS certificate for every connection; the recipient's
// page can make its own before it joins (recipientCertificate). The recipient
// commits to its certificate's fingerprint before the sender's offer exists, so
// someone in the middle must fix both certificates before it can learn the
// safety number they give (check.ts). Before its first description the page
// waits for a getStats round trip, because Chromium was seen handing the
// certificate to the transport asynchronously. Every fingerprint line of an
// SDP, in any spelling, must be the exact `a=fingerprint:sha-256 <value>` form
// and all must name one certificate; after setRemoteDescription the page reads
// the fingerprint back from the browser's own copy and refuses any difference.
// `check` says whether the sender's page will ask for the safety number; the
// server can flip it only for an emailed link, and then the two pages disagree
// and nothing about the file is shown (see frames.ts).
//
// seal_s/seal_r are sealSignal with direction "s"/"r"; the receiving side opens
// with the other side's direction, so the server cannot reflect a message back,
// swap one link's signals into another, or replay one attempt's signals into
// another (the attempt ID is in the AAD too; see keys.ts). The server only sees link IDs and
// opaque blobs: no SDP, no candidates, no DTLS fingerprints.
//
// Outgoing signals are sealed and sent in order through one queue; incoming
// relay data is handled in order through another. ICE candidates that arrive
// before the remote description are held until it is set, and candidates for
// another ICE username fragment than the remote description's are dropped.
//
// No DOM or UI here, and nothing about files or names: the data channel
// carries only encrypted frames (frames.ts), and its label is fixed.

import type { ClientMessage, ConnectionPath } from "@fidant/protocol";
import { certificateFingerprint, checkNumber, commitFingerprint, sdpFingerprint } from "./check.ts";
import { FRAME_VERSION } from "./frames.ts";
import { type Direction, openSignal, sealSignal } from "./keys.ts";
import {
  CHANNEL_LABEL,
  closedAnswer,
  markedVersion,
  parseSignalPayload,
  relayLine,
  type SignalCandidate,
  type SignalPayload,
  UNMARKED_VERSION,
  versionMarker,
} from "./peer-signal.ts";

/**
 * SCTP max message size to assume if the browser does not report one. RFC 8841
 * says 64 KiB when the remote SDP has no max-message-size attribute.
 */
export const DEFAULT_MAX_MESSAGE_SIZE = 65536;

/** How long to wait before reading a "stun" or unknown path again (see readPath). */
const PATH_RECHECK_MS = 1000;

/** How long after ICE moved to another pair the path is read: Chromium answers getStats from a cache for 50 ms. */
export const PAIR_SETTLE_MS = 100;

/** How long ICE gets without the relay: from the sender applying the answer, or the recipient sending it. */
export const RELAY_FALLBACK_MS = 3000;

/** How long a sender's page that may use the relay waits for its browser's first address before its offer (0209). */
const FIRST_ADDRESS_MS = 500;

/** The same without TURN, on a slow route that shows progress (0176). DTLS and the channel get what is left of the sender's 20 s, which run from the join. */
export const SLOW_DIRECT_MS = 10_000;

/** How long a dropped connection gets to come back, from the first rejoined of the drop, or from a recipient's straight "failed" (0039). */
export const RECOVERY_TIMEOUT_MS = 30_000;

export type PeerCloseReason =
  /** The data channel closed (the other side went away or closed it). */
  | "channel-closed"
  /** ICE or DTLS failed: the browsers could not reach each other. */
  | "connection-failed"
  /** The connection closed. */
  | "connection-closed"
  /** A relayed signal failed to open, had the wrong shape, or came out of order. */
  | "bad-signal"
  /** Could not seal or send our own offer or answer. */
  | "signal-failed"
  /** Setting up the connection threw (createOffer, setRemoteDescription, ...). */
  | "setup-failed"
  /** The other page runs a newer frame version, so this page must reload. */
  | "outdated"
  /** The other page runs an older frame version, so that page must reload. */
  | "peer-outdated"
  /** This browser can't build a connection: WebRTC is off or missing, or its certificate has no sha-256 fingerprint. */
  | "unsupported";

export type OpenPath = Exclude<ConnectionPath, "failed">;

export type PeerOpenInfo = {
  /** Largest message the channel accepts, in bytes. Check frames with assertFrameFits (frames.ts). */
  maxMessageSize: number;
  /**
   * How the browsers reached each other, from the selected candidate pair.
   * Resolves shortly after the channel opens; never rejects. Undefined when the
   * stats name no pair or can't be read: say nothing then, never "direct".
   */
  path: Promise<OpenPath | undefined>;
  /** Whether the safety number is on: the sender's own setting, or the recipient's from the offer. */
  check: boolean;
  /** The safety number from the two fingerprints, "ddd ddd". Show it; never send or log it. */
  checkNumber: Promise<string>;
};

export type PeerOptions = {
  /** Only `send` is used, so a fake works in place of a SignalingClient. */
  signaling: { send(message: ClientMessage): boolean };
  linkId: string;
  /** The recipient's attempt ID from its join; bound into every sealed signal. */
  attempt: string;
  /** From deriveSignalKey(secret, linkId). */
  signalKey: CryptoKey;
  /** From this pairing's `joined`, fresh for each peer: TURN credentials expire. */
  iceServers: RTCIceServer[];
  /** Sender only: whether this recipient's safety number is on. The recipient reads it from the offer. */
  check?: boolean;
  /**
   * Sender only: whether the sender allows our relay for this attempt, which its offer
   * tells the recipient. `iceServers` can lack TURN with it: the relay is down, or unknown here.
   */
  relayAllowed?: boolean;
  /**
   * Recipient only: the certificate from recipientCertificate, made for this
   * attempt. The peer commits to it instead of making its own. Never reuse one
   * across attempts: each connection gets a fresh certificate.
   */
  certificate?: RTCCertificate;
  /**
   * The RTCPeerConnection to build the connection with, for hosts without the
   * browser's own (the CLI). Defaults to the global one.
   */
  rtc?: typeof RTCPeerConnection;
  /**
   * How long ICE gets without the relay before the fallback or onSetupStalled,
   * in milliseconds. Defaults to RELAY_FALLBACK_MS. Only apps/e2e sets it, through
   * the CLI's test hooks, to reach the relay sooner; the send page never does.
   */
  relayFallbackMs?: number;
  /**
   * Recipient only: build the connection with every server from `joined`,
   * TURN included, instead of STUN only. Set it on an attempt that follows a
   * grant, so the recipient reserves its own relay as soon as it answers, if the
   * offer allows the relay. Ignored without a TURN URL and on the sender.
   */
  relayFromStart?: boolean;
  /** The channel is open, ordered, reliable, binaryType "arraybuffer". Called at most once. */
  onOpen(channel: RTCDataChannel, info: PeerOpenInfo): void;
  /**
   * The peer closed on its own. Called at most once, and never after close()
   * was called by the owner. `detail` can quote SDP, so never log it; `name`
   * is a caught error's name (see errorName), safe to log.
   */
  onClose(reason: PeerCloseReason, detail?: string, name?: string): void;
  /**
   * The attempt stalled: nothing has connected relayFallbackMs after the answer, or SLOW_DIRECT_MS
   * after it when the other side's STUN checks were arriving by then (0176), or ICE dropped later
   * than relayFallbackMs and before the channel opened (0166), and this peer got no TURN URL to add.
   * Called at most once.
   * The peer stays as it is, unless its connection reports "failed" or "closed", then or later:
   * it closes with "connection-failed" after this call.
   */
  onSetupStalled?(): void;
  /**
   * Recipient only: the connection went "disconnected", "failed" straight
   * from "connected", or "failed" while a recovery deadline runs, after the
   * channel opened, and the peer stays open. Any other "failed" with no
   * deadline closes the peer instead, except before the channel opens on a
   * peer with TURN servers, or on one without them before its stall. Send the
   * same `join` again. Called once per such state change, never on a timer:
   * each join is a pairing on the server.
   * Return false when no join goes now or later: on a straight "failed" the
   * peer then closes with "connection-failed". The return value counts only
   * there.
   */
  onStalled?(): boolean | undefined;
  /**
   * Sender only: the other side said that its group link takes no more submissions (peer-signal.ts).
   * Without it that signal is dropped, as any candidate for another ICE username fragment.
   * `answer` names what it has from this sender (`answerMark`), or is "".
   */
  onLinkClosed?(answer: string): void;
  /**
   * Sender only: the connection went "disconnected" after the channel opened.
   * Called once per such state change; the recipient's onStalled starts the recovery.
   */
  onDisconnected?(): void;
  /** The connection reports connected after the channel opened, which ends the page's wait for a restart. */
  onConnected?(): void;
  /**
   * After the channel opened, the connection is connected again or moved to another candidate
   * pair: how it runs now, undefined if that can't be read. Can repeat the last value.
   */
  onPath?(path: OpenPath | undefined): void;
  /**
   * This side added the relay's TURN servers to the connection: the sender's
   * fallback, or its offer when its browser has no address of its own (0209), the
   * recipient taking its restart-offer, or a recipient built with
   * relayFromStart, once it has an answer to an offer that didn't refuse the
   * relay. Called once per add that the browser accepted, and at most once per
   * connection on the recipient; a recovery never adds it.
   */
  onRelayAdded?(): void;
  /** Sender only: called once, when signaling took the offer, so the other end can learn this connection's safety number. */
  onOffer?(): void;
};

export type Peer = {
  /**
   * Handles the `data` of a relay message for this link. Never rejects: a bad
   * signal closes the peer with "bad-signal", except that a sender that has accepted
   * the answer ignores a signal that does not open or parse. Calls are processed in order.
   */
  handleRelay(data: string): Promise<void>;
  /** Recipient only: the answer went out, so this connection's safety number is fixed. */
  readonly answered: boolean;
  /** Whether the connection is up, DTLS included, whatever its channel says. */
  readonly connected: boolean;
  /** Without TURN: nothing had connected relayFallbackMs after the answer, and onSetupStalled hasn't been called. */
  readonly stallHeld: boolean;
  /** Whether the safety number is on, before the channel opens too. A recipient knows it once it has answered. */
  readonly check: boolean;
  /**
   * A repeated `joined` for this attempt arrived, with its ICE servers. Does
   * nothing before the channel opened, or on a recipient that never called
   * onStalled. Otherwise it starts the recovery deadline unless one runs, and
   * the sender restarts ICE and sends a restart-offer.
   */
  rejoined(iceServers: RTCIceServer[]): void;
  /**
   * The sender's new socket took this attempt back. What the old one carried may be lost, so a
   * recovery's restart-offer that waits for its answer is sent again.
   */
  resumed(): void;
  /** How the connection runs right now, from one read; undefined if that can't be read. */
  currentPath(): Promise<OpenPath | undefined>;
  /** Closes the channel and the connection. Safe to call more than once. */
  close(): void;
};

/** The SCTP max message size for a connection, with a safe fallback. */
export function maxMessageSizeOf(pc: RTCPeerConnection): number {
  const size = pc.sctp?.maxMessageSize;
  // 0 or a missing value means the browser did not say; Infinity means no limit.
  return size !== undefined && size > 0 ? size : DEFAULT_MAX_MESSAGE_SIZE;
}

type StatsEntry = {
  type?: string;
  selectedCandidatePairId?: string;
  nominated?: boolean;
  /** STUN checks from the other side. Missing in Firefox; node-datachannel lists no pair before ICE connects. */
  requestsReceived?: number;
  state?: string;
  localCandidateId?: string;
  remoteCandidateId?: string;
  candidateType?: string;
  /** "ip" in older stats and in node-datachannel's. */
  address?: string;
  ip?: string;
  port?: number;
};

/** A candidate line's "address port" and type, with any mDNS name as "local". Kept only in memory. */
export function candidateAt(candidate: string): [at: string, type: string | undefined] {
  // candidate:<foundation> <component> <protocol> <priority> <address> <port> typ <type> …
  const f = candidate.trim().split(/\s+/);
  return [`${f[4]?.toLowerCase().replace(/.*\.local$/, "local")} ${f[5]}`, f[7]];
}

/** No address, or a loopback, link-local or private one. */
const NOT_PUBLIC = /^($|10\.|127\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|::1$|f[c-e])/;

/**
 * How a connection runs, from an RTCStatsReport (or any Map of stats): "relay"
 * if either side of the selected candidate pair is a TURN relay candidate, or
 * the remote side is at an address that was `signaled` (from candidateAt) as one,
 * "stun" if either is server- or peer-reflexive, else "direct". The remote check
 * is for an address that ICE met as peer-reflexive before it was signaled:
 * Firefox and libdatachannel never correct that type. Undefined when no pair is
 * selected, a side of it has no type, or `mayRelay` and the remote side is at an
 * address that was never signaled: it can be the relay, whose candidate the
 * signaling server withheld. A signaled mDNS name counts by its port, as a browser that
 * can't resolve it never says what it stands for (0181), unless the remote address is
 * public or the port is 9, which every TCP-active candidate names. Addresses are only
 * compared, never kept, sent or logged.
 */
export function connectionPath(
  stats: ReadonlyMap<string, StatsEntry>,
  signaled: ReadonlyMap<string, string | undefined> = new Map(),
  mayRelay = false,
): OpenPath | undefined {
  const entries = [...stats.values()];
  const pairId = entries.find(
    (s) => s.type === "transport" && s.selectedCandidatePairId,
  )?.selectedCandidatePairId;
  const pair =
    (pairId ? stats.get(pairId) : undefined) ??
    entries.find((s) => s.type === "candidate-pair" && s.nominated && s.state === "succeeded");
  const [local, remote] = [pair?.localCandidateId, pair?.remoteCandidateId].map((id) =>
    id ? stats.get(id) : undefined,
  );
  const types = [local?.candidateType, remote?.candidateType];
  const address = (remote?.address ?? remote?.ip ?? "").toLowerCase();
  const known =
    signaled.get(`${address} ${remote?.port}`) ??
    (NOT_PUBLIC.test(address) && remote?.port !== 9
      ? signaled.get(`local ${remote?.port}`)
      : undefined);
  if (types.includes("relay") || known === "relay") {
    return "relay";
  }
  if (types.includes(undefined) || (mayRelay && types[1] === "prflx" && !known)) {
    return undefined;
  }
  if (types.includes("srflx") || types.includes("prflx")) {
    return "stun";
  }
  return "direct";
}

/** Whether STUN checks from the other side arrived, which a blocked route never shows (0176). */
function checksArrived(stats: ReadonlyMap<string, StatsEntry>): boolean {
  return [...stats.values()].some(
    (s) => s.type === "candidate-pair" && (s.requestsReceived ?? 0) > 0,
  );
}

/** A caught error's name, such as "OperationError", if it is a plain identifier. */
export function errorName(error: unknown): string | undefined {
  return error instanceof Error && /^[A-Za-z]{1,40}$/.test(error.name) ? error.name : undefined;
}

/** A setup failure that names its close reason; `reason` "unsupported" means this browser can't build a connection. */
export class PeerError extends Error {
  readonly reason: PeerCloseReason;
  constructor(reason: PeerCloseReason, message: string) {
    super(message);
    this.reason = reason;
  }
}

function toCandidate(candidate: RTCIceCandidate): SignalCandidate {
  return {
    candidate: candidate.candidate,
    sdpMid: candidate.sdpMid ?? null,
    sdpMLineIndex: candidate.sdpMLineIndex ?? null,
    usernameFragment: candidate.usernameFragment ?? null,
  };
}

const urlsOf = (server: RTCIceServer) => [server.urls].flat();

/** True when any of `servers` is a TURN server (`turn:` or `turns:`). */
export const hasTurn = (servers: readonly RTCIceServer[] | undefined): boolean =>
  (servers ?? []).some((server) =>
    urlsOf(server).some((url) => url.startsWith("turn:") || url.startsWith("turns:")),
  );

function iceUfrag(sdp = ""): string | undefined {
  return /^a=ice-ufrag:(\S+)/m.exec(sdp)?.[1];
}

function stunOf(servers: RTCIceServer[]): RTCIceServer[] {
  return servers
    .map((server) => ({ urls: urlsOf(server).filter((url) => url.startsWith("stun:")) }))
    .filter((server) => server.urls.length > 0);
}

function isConnected(state: RTCIceConnectionState): boolean {
  return state === "connected" || state === "completed";
}

/** Whether this browser has WebRTC and can make the connection's certificate. Synchronous, so a page can check before it opens a socket. */
export function webRtcAvailable(): boolean {
  return typeof RTCPeerConnection !== "undefined" && !!RTCPeerConnection.generateCertificate;
}

function newCertificate(
  rtc: typeof RTCPeerConnection = RTCPeerConnection,
): Promise<RTCCertificate> {
  return rtc.generateCertificate({
    name: "ECDSA",
    namedCurve: "P-256",
  } as EcKeyGenParams);
}

/** The certificate's sha-256 fingerprint; without one this browser can't give a safety number. */
function fingerprintOf(cert: RTCCertificate): string {
  try {
    return certificateFingerprint(cert);
  } catch (error) {
    throw new PeerError("unsupported", error instanceof Error ? error.message : "no fingerprint");
  }
}

/**
 * A fresh certificate for one recipient attempt, made before the page joins so
 * a browser that can't connect never takes part in a pairing. Rejects with a
 * PeerError whose reason is "unsupported" when WebRTC is missing or the
 * certificate has no sha-256 fingerprint; any other rejection is the browser's
 * own error. Hand it to createRecipientPeer as `certificate`, once.
 */
export async function recipientCertificate(): Promise<RTCCertificate> {
  if (!webRtcAvailable()) {
    throw new PeerError("unsupported", "no RTCPeerConnection");
  }
  const cert = await newCertificate();
  fingerprintOf(cert);
  return cert;
}

function startPeer(options: PeerOptions, side: Direction): Peer {
  const { signaling, linkId, attempt, signalKey } = options;
  const other: Direction = side === "s" ? "r" : "s";
  const stunOnly = stunOf(options.iceServers);
  let withTurn = hasTurn(options.iceServers);
  const relayFallbackMs = options.relayFallbackMs ?? RELAY_FALLBACK_MS;

  let pc: RTCPeerConnection | undefined;
  let closed = false;
  let channel: RTCDataChannel | undefined;
  let opened = false;
  let gotOffer = false;
  let commit: string | undefined;
  /** The other page's frame version, from its version marker. */
  let theirVersion: number | undefined;
  let offerFingerprint: string | undefined;
  /** The other side's fingerprint in the safety number; a restart must carry the same one. */
  let theirFingerprint: string | undefined;
  let answered = false;
  // Relays run one at a time and an answer that isn't accepted closes the
  // peer, so this one flag both refuses a second answer and lets late relays
  // through (handleRelay).
  let answerAccepted = false;
  let ownFingerprint: string | undefined;
  let check = side === "s" && options.check === true;
  let resolveNumber: (value: string) => void = () => {};
  const number = new Promise<string>((resolve) => {
    resolveNumber = resolve;
  });
  /** Set when the sender starts its restart-offer, or the recipient takes one. */
  let restarted = false;
  let gotRestartAnswer = false;
  /** Set when a restart signal arrived with the path already up; later ones are ignored too. */
  let ignoredRestart = false;
  let relayTimer: ReturnType<typeof setTimeout> | undefined;
  /** Without TURN: relayFallbackMs passed since the answer, so a path that drops now has stalled. */
  let stallDue = false;
  let stallHeld = false;
  let stallReported = false;
  /** The candidates named before the sender's page has made its offer: they follow it. */
  let held: Array<RTCIceCandidate | null> | undefined;
  /** Whether this connection got the TURN servers; a recovery uses TURN only then. */
  let relayAdded = false;
  /** Builds the connection. Again only before a description went out: the new one replaces it. */
  let connect: (withRelay: boolean) => void = () => {};
  /** Recipient: it called onStalled. Sender: it got a rejoined. The once-only restart rules end here. */
  let recovers = false;
  /**
   * Sender: a recovery's restart-offer waits for its answer, and only that answer ends the wait.
   * A later rejoined must not make a second offer: the answer would meet fresh credentials.
   * ponytail: the repeat names the addresses this side had when it made the offer; tag offers and
   * answers with a counter, and make a new one, if a sender that changes network meanwhile matters.
   */
  let recoveryOffered = false;
  /** Runs from the first rejoined of a drop, or from a recipient's straight "failed", until the connection is connected. */
  let recoveryTimer: ReturnType<typeof setTimeout> | undefined;
  /** The deadline started while the connection was connected: no drop needed it yet, so leaving "connected" starts it again. */
  let deadlineEarly = false;
  /** The connection left "connected" ("disconnected" or "failed") and has not come back. */
  let dropped = false;
  /** The newest path read, so that one it overtook reports nothing stale. */
  let newestPath: Promise<OpenPath | undefined>;
  /** The remote candidates that were signaled, for connectionPath. Memory only. */
  const signaled = new Map<string, string | undefined>();
  /** Either side can use the relay. A recipient learns from the sealed offer that neither can. */
  let mayRelay = side === "r" || options.relayAllowed === true;
  const pendingCandidates: Array<SignalCandidate | null> = [];
  let outgoing: Promise<void> = Promise.resolve();
  let incoming: Promise<void> = Promise.resolve();

  function teardown(): void {
    closed = true;
    clearTimeout(relayTimer);
    clearTimeout(recoveryTimer);
    if (channel) {
      channel.onopen = null;
      channel.onclose = null;
      channel.close();
    }
    if (pc) {
      release(pc);
    }
  }

  function release(old: RTCPeerConnection): void {
    old.onicecandidate = null;
    old.onconnectionstatechange = null;
    old.ondatachannel = null;
    old.close();
  }

  function connection(): RTCPeerConnection {
    if (!pc) {
      throw new PeerError("setup-failed", "no connection");
    }
    return pc;
  }

  function fail(reason: PeerCloseReason, detail?: string, name?: string): void {
    if (closed) {
      return;
    }
    teardown();
    if (detail === undefined) {
      options.onClose(reason);
    } else {
      options.onClose(reason, detail, name);
    }
  }

  function failWith(error: unknown, fallback: PeerCloseReason): void {
    if (error instanceof PeerError) {
      fail(error.reason, error.message);
    } else {
      fail(fallback, error instanceof Error ? error.message : String(error), errorName(error));
    }
  }

  /** Seals and sends a signal, in order. `required` signals close the peer if they fail. `sent` runs once signaling took it. */
  function sendSignal(payload: SignalPayload, required: boolean, sent?: () => void): void {
    outgoing = outgoing.then(async () => {
      if (closed) {
        return;
      }
      try {
        const data = await sealSignal(signalKey, linkId, attempt, side, payload);
        if (closed) {
          return;
        }
        if (signaling.send({ t: "relay", link: linkId, data })) {
          sent?.();
        } else if (required) {
          fail("signal-failed", "signaling is not connected");
        }
      } catch (error) {
        if (required) {
          failWith(error, "signal-failed");
        }
      }
    });
  }

  function sendCandidate(candidate: RTCIceCandidate | null): void {
    sendSignal({ kind: "ice", candidate: candidate ? toCandidate(candidate) : null }, false);
  }

  function attachChannel(next: RTCDataChannel): void {
    channel = next;
    next.binaryType = "arraybuffer";
    next.onopen = () => {
      // onOpen must not wait for the path: the other side may send at once,
      // and messages that arrive before onmessage is set are lost.
      // Chromium has been seen to fire open twice on one channel; a second reader fails the transfer.
      // Between the two, readyState reads "connecting", which channel-open.ts waits out. The second
      // may never come; channel-open.ts says what happens then.
      if (!closed && !opened) {
        opened = true;
        connection().sctp?.transport?.iceTransport?.addEventListener(
          "selectedcandidatepairchange",
          pairChanged,
        );
        options.onOpen(next, {
          maxMessageSize: maxMessageSizeOf(connection()),
          path: readPath(),
          check,
          checkNumber: number,
        });
      }
    };
    next.onclose = () => {
      // Firefox closes an unopened channel with an ICE that failed: the stall decides then, as for the connection.
      if (withTurn || opened || pathUp() || connection().connectionState !== "failed") {
        fail("channel-closed");
      }
    };
  }

  /** The newest read wins: an older one that ends later resolves to the newest one's path. */
  function readPath(): Promise<OpenPath | undefined> {
    const path: Promise<OpenPath | undefined> = readPathOnce().then((value) =>
      path === newestPath ? value : newestPath,
    );
    newestPath = path;
    return path;
  }

  function reportPath(): void {
    const path = readPath();
    void path.then((value) => {
      if (!closed && path === newestPath) {
        options.onPath?.(value);
      }
    });
  }

  // ponytail: a pair used for less than PAIR_SETTLE_MS is missed; read getSelectedCandidatePair() here if that matters.
  function pairChanged(): void {
    setTimeout(() => {
      // Otherwise the peer closed, or "connected" reads it.
      if (connection().connectionState === "connected") {
        reportPath();
      }
    }, PAIR_SETTLE_MS);
  }

  function currentPath(): Promise<OpenPath | undefined> {
    return connection()
      .getStats()
      .then(
        (stats) => connectionPath(stats, signaled, mayRelay),
        () => undefined,
      );
  }

  async function readPathOnce(): Promise<OpenPath | undefined> {
    const first = await currentPath();
    if ((first && first !== "stun") || closed) {
      return first;
    }
    // A remote candidate shows as peer-reflexive while its trickled signal is
    // still being opened, even on one network. The browser corrects the type
    // once the candidate is added, so read again a moment later. A restart leaves
    // Firefox without a selected pair for a moment, so an unknown path gets the same.
    await new Promise((resolve) => setTimeout(resolve, PATH_RECHECK_MS));
    const second = await currentPath();
    return closed || !(second || mayRelay) ? first : second;
  }

  async function addCandidate(candidate: SignalCandidate | null): Promise<void> {
    const ufrag = iceUfrag(connection().remoteDescription?.sdp);
    // A candidate trickled before an ICE restart can arrive after it.
    if (
      candidate !== null &&
      candidate.usernameFragment !== null &&
      candidate.usernameFragment !== ufrag
    ) {
      return;
    }
    if (candidate === null || candidate.candidate === "") {
      // End of candidates. Older browsers reject this; it only speeds up
      // ICE completing, so a failure is harmless.
      try {
        await connection().addIceCandidate(candidate ?? undefined);
      } catch {}
      return;
    }
    await connection().addIceCandidate(candidate);
    signaled.set(...candidateAt(candidate.candidate));
  }

  async function setRemote(type: "offer" | "answer", sdp: string, expected: string): Promise<void> {
    await connection().setRemoteDescription({ type, sdp });
    const sdpRead = connection().remoteDescription?.sdp;
    if ((sdpRead === undefined ? undefined : sdpFingerprint(sdpRead)) !== expected) {
      throw new PeerError("bad-signal", "the browser read another fingerprint");
    }
    for (const line of sdp.match(/^a=candidate:.*$/gm) ?? []) {
      signaled.set(...candidateAt(line));
    }
    const queued = pendingCandidates.splice(0);
    for (const candidate of queued) {
      await addCandidate(candidate);
    }
  }

  /** Sets and returns our own description, and its one fingerprint. */
  async function describe(kind: "offer" | "answer"): Promise<{ sdp: string; fingerprint: string }> {
    const pc = connection();
    await pc.setLocalDescription();
    const sdp = pc.localDescription?.sdp;
    const fingerprint = sdp ? sdpFingerprint(sdp) : undefined;
    if (!sdp || !fingerprint) {
      throw new PeerError("setup-failed", `no local ${kind} with one fingerprint`);
    }
    return { sdp, fingerprint };
  }

  function remoteFingerprint(sdp: string): string {
    const fingerprint = sdpFingerprint(sdp);
    if (!fingerprint) {
      throw new PeerError("bad-signal", "no single sha-256 fingerprint");
    }
    return fingerprint;
  }

  /** Once our own signals are out, throws if the other page runs another frame version. */
  async function checkVersion(): Promise<void> {
    const theirs = theirVersion ?? UNMARKED_VERSION;
    if (theirs === FRAME_VERSION) {
      return;
    }
    // Our marker must reach the other page first, so that it can say which page is older.
    await outgoing;
    throw new PeerError(
      theirs > FRAME_VERSION ? "outdated" : "peer-outdated",
      `the other page runs frame version ${theirs}`,
    );
  }

  async function handleSignal(payload: SignalPayload): Promise<void> {
    switch (payload.kind) {
      case "commit": {
        if (side !== "s" || commit !== undefined) {
          throw new PeerError("bad-signal", "unexpected commit");
        }
        await checkVersion();
        commit = payload.hash;
        // Not in the CLI, which has the relay from the start then and holds its candidates until the answer.
        held = withTurn && !options.rtc ? [] : undefined;
        let offer = await describe("offer");
        if (held && (await hasNoAddress())) {
          held = undefined;
          connect(true);
          await certificateReady();
          offer = await describe("offer");
          options.onRelayAdded?.();
        }
        offerFingerprint = offer.fingerprint;
        const sdp = offer.sdp + relayLine(options.relayAllowed === true);
        sendSignal({ kind: "offer", sdp, check }, true, options.onOffer);
        held?.forEach(sendCandidate);
        held = undefined;
        return;
      }
      case "offer": {
        if (side !== "r" || gotOffer) {
          throw new PeerError("bad-signal", "unexpected offer");
        }
        await checkVersion();
        gotOffer = true;
        // An offer that says nothing rules no relay out of the route it names, but allows none here.
        mayRelay = !payload.sdp.includes(relayLine(false));
        if (withTurn && !payload.sdp.includes(relayLine(true))) {
          withTurn = false;
          if (relayAdded) {
            connect(false);
            await certificateReady();
          }
        }
        const theirs = remoteFingerprint(payload.sdp);
        check = payload.check;
        await setRemote("offer", payload.sdp, theirs);
        const answer = await describe("answer");
        if (answer.fingerprint !== ownFingerprint) {
          throw new PeerError("setup-failed", "the answer names another certificate");
        }
        if (relayAdded) {
          options.onRelayAdded?.();
        }
        sendSignal({ kind: "answer", sdp: answer.sdp }, true);
        answered = true;
        if (!withTurn && !closed) {
          relayTimer = setTimeout(stallUnlessSlow, relayFallbackMs);
        }
        theirFingerprint = theirs;
        resolveNumber(await checkNumber(theirs, answer.fingerprint));
        return;
      }
      case "answer": {
        if (side !== "s" || answerAccepted || commit === undefined || !offerFingerprint) {
          throw new PeerError("bad-signal", "unexpected answer");
        }
        const theirs = remoteFingerprint(payload.sdp);
        if ((await commitFingerprint(theirs)) !== commit) {
          throw new PeerError("bad-signal", "answer does not match the commitment");
        }
        await setRemote("answer", payload.sdp, theirs);
        answerAccepted = true;
        theirFingerprint = theirs;
        if (!closed) {
          relayTimer = setTimeout(withTurn ? fallBackToRelay : stallUnlessSlow, relayFallbackMs);
        }
        resolveNumber(await checkNumber(offerFingerprint, theirs));
        return;
      }
      case "restart-offer": {
        if (side !== "r" || !answered || (restarted && !recovers)) {
          throw new PeerError("bad-signal", "unexpected restart-offer");
        }
        if (!recovers) {
          // An honest offer can cross the channel opening; an open path stays as it is.
          if (ignoredRestart) {
            return;
          }
          if (pathUp()) {
            ignoredRestart = true;
            return;
          }
        }
        restarted = true;
        const theirs = remoteFingerprint(payload.sdp);
        if (theirs !== theirFingerprint) {
          throw new PeerError("bad-signal", "the restart names another certificate");
        }
        // A recovery never adds the relay; rejoined set its servers.
        if (withTurn && !recovers && !relayAdded) {
          try {
            addRelay();
          } catch {
            // Without its own relay, the sender's relay candidates can still connect.
          }
        }
        await setRemote("offer", payload.sdp, theirs);
        const answer = await describe("answer");
        if (answer.fingerprint !== ownFingerprint) {
          throw new PeerError("setup-failed", "the answer names another certificate");
        }
        // An answer lost in a recovery is sent again when the offer comes again, or left to the deadline.
        sendSignal({ kind: "restart-answer", sdp: answer.sdp }, !recovers);
        return;
      }
      case "restart-answer": {
        if (side !== "s" || (!recovers && (!restarted || gotRestartAnswer))) {
          throw new PeerError("bad-signal", "unexpected restart-answer");
        }
        if (recovers) {
          const ufrag = iceUfrag(payload.sdp);
          if (ufrag !== undefined && ufrag === iceUfrag(connection().remoteDescription?.sdp)) {
            // A second answer to an offer sent twice, already applied: the next offer's has new credentials.
            return;
          }
          recoveryOffered = false;
          if (connection().signalingState !== "have-local-offer") {
            return;
          }
        } else {
          if (ignoredRestart) {
            return;
          }
          if (pathUp()) {
            ignoredRestart = true;
            return;
          }
        }
        gotRestartAnswer = true;
        const theirs = remoteFingerprint(payload.sdp);
        if (theirs !== theirFingerprint) {
          throw new PeerError("bad-signal", "the restart names another certificate");
        }
        await setRemote("answer", payload.sdp, theirs);
        return;
      }
      case "ice": {
        const answer = closedAnswer(payload);
        if (side === "s" && options.onLinkClosed && answer !== undefined) {
          options.onLinkClosed(answer);
          return;
        }
        const version = markedVersion(payload);
        // A marker counts only before the commit or offer; a later one is dropped by its fragment.
        if (
          version !== undefined &&
          theirVersion === undefined &&
          commit === undefined &&
          !gotOffer
        ) {
          theirVersion = version;
          await checkVersion();
          return;
        }
        if (connection().remoteDescription) {
          await addCandidate(payload.candidate);
        } else {
          pendingCandidates.push(payload.candidate);
        }
        return;
      }
    }
  }

  /** Whether the gathering ended within FIRST_ADDRESS_MS with no address, as in a browser that may only use a relay. */
  async function hasNoAddress(): Promise<boolean> {
    const pc = connection();
    const named = () => held?.some((candidate) => candidate?.candidate);
    const settled = () => named() || !["new", "gathering"].includes(pc.iceGatheringState);
    if (!settled()) {
      await new Promise<void>((resolve) => {
        const check = () => {
          if (settled()) {
            resolve();
          }
        };
        pc.addEventListener("icecandidate", check);
        pc.addEventListener("icegatheringstatechange", check);
        setTimeout(resolve, FIRST_ADDRESS_MS);
      });
    }
    return !closed && !named() && pc.iceGatheringState === "complete";
  }

  /** ICE connected or the channel opened. */
  function pathUp(): boolean {
    return isConnected(connection().iceConnectionState) || channel?.readyState === "open";
  }

  /** The stall is due: stalls now, or at SLOW_DIRECT_MS when the other side's checks arrive but ICE is still connecting. */
  async function stallUnlessSlow(): Promise<void> {
    stallDue = true;
    stallHeld = !pathUp();
    const slow = await connection()
      .getStats()
      .then(checksArrived, () => false);
    if (closed) {
      return;
    }
    if (slow && connection().iceConnectionState === "checking") {
      relayTimer = setTimeout(stalled, SLOW_DIRECT_MS - relayFallbackMs);
    } else {
      stalled();
    }
  }

  /** Never runs on a closed peer: its callers check, or teardown cleared them. */
  function stalled(): void {
    if (pathUp()) {
      return;
    }
    if (!stallReported) {
      stallReported = true;
      options.onSetupStalled?.();
    }
    if (["failed", "closed"].includes(connection().connectionState)) {
      fail("connection-failed");
    }
  }

  function addRelay(): void {
    const pc = connection();
    pc.setConfiguration({ ...pc.getConfiguration(), iceServers: options.iceServers });
    relayAdded = true;
    options.onRelayAdded?.();
  }

  /** Makes the offer that follows restartIce() and sends it as restart-offer. */
  async function sendRestartOffer(required: boolean): Promise<void> {
    const offer = await describe("offer");
    if (offer.fingerprint !== offerFingerprint) {
      throw new PeerError("setup-failed", "the restart offer names another certificate");
    }
    sendSignal({ kind: "restart-offer", sdp: offer.sdp }, required);
  }

  /** Adds TURN and restarts ICE, in order with the relayed signals, unless ICE connected or the channel opened. */
  function fallBackToRelay(): void {
    incoming = incoming
      .then(async () => {
        const pc = connection();
        if (closed || pathUp()) {
          return;
        }
        try {
          if (!relayAdded) {
            addRelay();
          }
          pc.restartIce();
        } catch {
          // An old browser: the connection keeps trying without the relay.
          return;
        }
        restarted = true;
        await sendRestartOffer(true);
      })
      .catch((error: unknown) => {
        failWith(error, "setup-failed");
      });
  }

  /**
   * Sends the recovery's restart-offer that waits for its answer again, if one does: the same one,
   * with the candidates found since, because its answer may be on its way.
   */
  function repeatOffer(): void {
    const sdp = connection().localDescription?.sdp;
    if (recoveryOffered && sdp) {
      sendSignal({ kind: "restart-offer", sdp }, false);
    }
  }

  function resumed(): void {
    incoming = incoming.then(() => {
      if (!closed) {
        repeatOffer();
      }
    });
  }

  /**
   * In order with the relayed signals, like fallBackToRelay. The sender makes one offer per
   * recovery step: a rejoined while its offer waits for the answer updates the servers and sends
   * the same offer again.
   */
  function rejoined(iceServers: RTCIceServer[]): void {
    incoming = incoming
      .then(async () => {
        if (closed || !opened || (side === "r" && !recovers)) {
          return;
        }
        const pc = connection();
        recovers = true;
        if (recoveryTimer === undefined) {
          startDeadline(pc.connectionState === "connected");
        }
        try {
          pc.setConfiguration({
            ...pc.getConfiguration(),
            iceServers: relayAdded ? iceServers : stunOf(iceServers),
          });
        } catch {
          // The restart runs with the servers the connection has.
        }
        if (side === "r") {
          return;
        }
        if (recoveryOffered) {
          repeatOffer();
          return;
        }
        try {
          pc.restartIce();
        } catch {
          // An old browser: the deadline ends it unless the route comes back by itself.
          return;
        }
        // An offer lost here is sent again at the next rejoined, or left to the deadline.
        await sendRestartOffer(false);
        recoveryOffered = true;
      })
      .catch((error: unknown) => {
        failWith(error, "setup-failed");
      });
  }

  /** Starts a full recovery deadline, in place of any that runs. `early`: the connection is still connected. */
  function startDeadline(early: boolean): void {
    clearTimeout(recoveryTimer);
    deadlineEarly = early;
    recoveryTimer = setTimeout(() => {
      recoveryTimer = undefined;
      deadlineEarly = false;
      if (connection().connectionState !== "connected") {
        fail("connection-failed");
      }
    }, RECOVERY_TIMEOUT_MS);
  }

  async function setup(): Promise<void> {
    const rtc = options.rtc ?? (webRtcAvailable() ? RTCPeerConnection : undefined);
    if (!rtc?.generateCertificate) {
      throw new PeerError("unsupported", "no RTCPeerConnection");
    }
    const cert = options.certificate ?? (await newCertificate(rtc));
    if (closed) {
      return;
    }
    connect = (withRelay) => {
      if (closed) {
        return;
      }
      if (channel) {
        channel.onclose = null;
      }
      if (pc) {
        release(pc);
      }
      relayAdded = withRelay;
      const iceServers = withRelay ? options.iceServers : stunOnly;
      use(new rtc({ iceServers, certificates: [cert] }));
    };
    // STUN only, so a direct route wins whenever there is one; see fallBackToRelay.
    // A recipient after a grant starts with TURN too: the CLI can't add it later.
    connect(side === "r" && options.relayFromStart === true && withTurn);
    if (side === "r") {
      ownFingerprint = fingerprintOf(cert);
      sendSignal({ kind: "commit", hash: await commitFingerprint(ownFingerprint) }, true);
    }
    await certificateReady();
  }

  /**
   * Chromium was seen handing the certificate to the transport asynchronously:
   * an offer applied before that fails with "Fingerprint provided but no
   * identity available", and the connection can't recover. getStats queues
   * behind the hand-off (FID-194). A browser whose getStats rejects still sets
   * up, and a real identity failure still surfaces in describe().
   */
  async function certificateReady(): Promise<void> {
    await connection()
      .getStats()
      .catch(() => undefined);
  }

  /** Makes `next` this peer's connection, with its handlers and, on the sender, its channel. */
  function use(next: RTCPeerConnection): void {
    pc = next;
    next.onicecandidate = (event) => {
      if (held) {
        held.push(event.candidate);
      } else {
        sendCandidate(event.candidate);
      }
    };

    next.onconnectionstatechange = () => {
      const state = next.connectionState;
      if (state === "closed" && (withTurn || opened || !stallDue || pathUp())) {
        fail("connection-closed");
      } else if (state === "connected") {
        dropped = false;
        clearTimeout(recoveryTimer);
        recoveryTimer = undefined;
        deadlineEarly = false;
        if (opened) {
          options.onConnected?.();
          reportPath();
        }
      } else if (state === "disconnected" || state === "failed" || state === "closed") {
        if (deadlineEarly) {
          startDeadline(false);
        }
        // Straight from "connected" to "failed": the recipient asks, and its own deadline runs.
        const straight =
          state === "failed" &&
          !dropped &&
          side === "r" &&
          opened &&
          options.onStalled !== undefined &&
          recoveryTimer === undefined;
        dropped = true;
        if (straight) {
          recovers = true;
          if (options.onStalled?.() === false) {
            fail("connection-failed");
          } else {
            startDeadline(false);
          }
        } else if (state === "failed" && withTurn && !opened && !pathUp()) {
          // Not final: it only means no candidate pair is left so far, and the relay or a candidate
          // that can use it may still come. The page's setup or connect timeout bounds the wait.
          // With ICE connected, it is DTLS that failed, which nothing mends.
        } else if (!withTurn && !opened && !pathUp()) {
          // Before the stall is due, its timer handles a connection that is still down.
          if (stallDue) {
            stalled();
          }
        } else if (state === "failed" && recoveryTimer === undefined) {
          // No repeated joined in this drop: the other page is gone.
          fail("connection-failed");
        } else if (side === "r" && opened && options.onStalled) {
          recovers = true;
          options.onStalled();
        } else if (side === "s" && opened && state === "disconnected") {
          options.onDisconnected?.();
        }
      }
    };

    if (side === "s") {
      attachChannel(next.createDataChannel(CHANNEL_LABEL, { ordered: true }));
    } else {
      next.ondatachannel = (event) => {
        if (channel || event.channel.label !== CHANNEL_LABEL || !event.channel.ordered) {
          fail("bad-signal", "unexpected data channel");
          return;
        }
        attachChannel(event.channel);
      };
    }
  }

  sendSignal(versionMarker(FRAME_VERSION), true);
  // Relayed signals wait for the certificate and the connection.
  incoming = setup().catch((error: unknown) => {
    failWith(error, "setup-failed");
  });

  return {
    handleRelay(data) {
      incoming = incoming.then(async () => {
        if (closed) {
          return;
        }
        let payload: SignalPayload | undefined;
        try {
          payload = parseSignalPayload(await openSignal(signalKey, linkId, attempt, other, data));
        } catch {
          payload = undefined;
        }
        if (closed) {
          return;
        }
        if (!payload) {
          if (side === "s" && answerAccepted) {
            return;
          }
          fail("bad-signal", "signal did not open or had the wrong shape");
          return;
        }
        try {
          await handleSignal(payload);
        } catch (error) {
          failWith(error, "setup-failed");
        }
      });
      return incoming;
    },
    get answered() {
      return answered;
    },
    get connected() {
      return pc?.connectionState === "connected";
    },
    get stallHeld() {
      return stallHeld && !stallReported;
    },
    get check() {
      return check;
    },
    rejoined,
    resumed,
    currentPath,
    close() {
      if (!closed) {
        teardown();
      }
    },
  };
}

/**
 * Starts the sender side for a recipient that joined `linkId`: creates the
 * data channel, and sends the offer once the recipient's commit arrives.
 */
export function createSenderPeer(options: PeerOptions): Peer {
  return startPeer(options, "s");
}

/**
 * Starts the recipient side after it joined `linkId`: commits to its
 * certificate, then waits for the sender's offer (passed in through
 * handleRelay) and answers it.
 */
export function createRecipientPeer(options: PeerOptions): Peer {
  return startPeer(options, "r");
}
