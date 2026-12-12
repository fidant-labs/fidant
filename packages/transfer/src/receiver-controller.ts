// The recipient's connection, which the receive page runs through (decision 0147): it runs the
// attempts on one link or request. Each attempt gets a fresh attempt ID and its own socket on
// `signalingUrl`. The controller sends every signaling message itself: an emailed link's `gate` and
// code, `join`, `resume`. It answers the server's refusals, `host-gone`, `error` and a dropped
// socket, takes a request's sender key (derive, then the pin) before any peer exists,
// makes the peer with this attempt's certificate, waits while the sender is asked for our relay
// and starts the attempts a grant asks for, runs the connect and offer timers, joins again after
// a stall, and keeps a peer up after DECLINE or RECEIPT, and a group's socket, until they may go.
// Once the data channel opens it runs receiveFile on it: it hands over the part a lost connection
// kept, wires a request's safety number, joins again on a channel stuck on "connecting", declines
// a group's offer over its cap, maps receiveFile's result or error to the attempt's end, and keeps
// the part a lost connection leaves for the next attempt, only on an end whose Try again continues
// it (keepsPart). It says why each attempt ended (`onEnd`).
//
// A one-to-one request's pin (request-pin.ts, decision 0107) is the controller's: the first take
// pins its sender key, and so does the caller's `pin` once the requester answered that key's
// safety number (0120). `unpin`, on Wait for a new sender, and an answer that doesn't match the
// form, clear it.
//
// The caller keeps everything it shows and stores: views, words, pickers and sinks (the hooks
// `receive` returns per attempt), traces (from `onEvent` and `onMessage`), and the tab's session
// storage for the relay grant and the emailed link's token (`session`).
//
// The rules are the receive page's, as ReceivePage.tsx's header describes them; the pure ones are
// in receive-guards.ts. Every new attempt it starts by itself goes through `again`, which holds
// the counts and their caps (MAX_REJOINS, MAX_TURN_RESTARTS); only `start()` starts one without it.
//
// It logs nothing. The link's secret, the request's keys and the derived secret stay in the memory
// of the page that made it.

import type { CodeResult, JoinedMessage, RefuseReason } from "@fidant/protocol";
import { encodeBase64url } from "./base64url.ts";
import { type BundleEntry, BundleSink } from "./bundle.ts";
import type { Field } from "./form.ts";
import { deriveSignalKey } from "./keys.ts";
import { LINK_ID_BYTES } from "./link.ts";
import { createRecipientPeer, type OpenPath, type Peer, type PeerOpenInfo } from "./peer.ts";
import {
  type FileOffer,
  GROUP_OFFER_MS,
  ReceiveError,
  type Resumable,
  receiveFile,
  type Sink,
} from "./receive-file.ts";
import {
  certificateProblem,
  createRestartWatch,
  endsAttempt,
  endsGroup,
  errorProblem,
  hostGoneAction,
  joinedAction,
  joinsAgain,
  keepsDeadPeer,
  keepsPart,
  onSocketClose,
  onSocketOpen,
  relayFromStart,
  relayRoute,
  resumeAction,
  retriesRefusal,
  takesGate,
  takesOffer,
  takesRefusal,
  turnRefused,
  waitsForRelay,
} from "./receive-guards.ts";
import { deriveRequestSecret, parseJobKey } from "./request.ts";
import { takesSender } from "./request-pin.ts";
import {
  connectSignaling,
  retryDelay,
  type SignalingClient,
  type SignalingOptions,
} from "./signaling-client.ts";
import { isTextOffer } from "./text-secret.ts";

/** Every wait, in milliseconds, with the names `fidant receive` (FID-884) gives them. */
const DELAYS = {
  /** From the start of an attempt, or each `join` or `joined`, until the channel opens. */
  connect: 30_000,
  /** In a group, from the sender's key until its offer (decision 0125). */
  offer: GROUP_OFFER_MS,
  /** Before the same `join`, or a new attempt, after `busy` (decisions 0074 and 0131), and before a group's page parks again. */
  busy: 5000,
  /** Before the same `join` after `starting` (decision 0018). */
  starting: 1000,
  /** After the peer drops, for a `host-gone` that says the sender left. */
  hostGoneGrace: 1000,
  /** A one-to-one request's channel open this long starts the count of MAX_REJOINS over (decision 0131). */
  steady: 10_000,
  /** After DECLINE or RECEIPT, for the sender to close the channel, and a group's hold (decisions 0124 and 0125). */
  linger: 5000,
  /** Before parking again after the socket dropped, by how often it did in a row. */
  repark: retryDelay,
};

/** How many new attempts follow a socket that drops after opening, or a channel stuck on "connecting", before giving up. */
const MAX_REJOINS = 4;
/**
 * How many new attempts `refused` with `turn` starts by itself before the next `start()`.
 * Counted apart from MAX_REJOINS (decision 0036), since our server can forge the message.
 */
const MAX_TURN_RESTARTS = 4;

/** Why an attempt ended with an error, in `fidant receive`'s words where it has the same end. */
export type ReceiverProblem =
  /** A server from before 0074, which can't hold a request. */
  | "old-server"
  /** The server reported an error, the socket kept dropping, or no `joined` came in time. */
  | "server"
  /** The sender's key wasn't a key, or was the request's own. */
  | "bad-key"
  /** The pin refused the sender's key. */
  | "taken"
  /** The recipient said the safety numbers differ. */
  | "differs"
  /** The connection failed, dropped or never opened. */
  | "lost"
  /** This attempt's certificate couldn't be made, for a reason Try again may get past. */
  | "connect"
  /** This browser can't build a connection. */
  | "browser"
  /** The sender's safety number is on, and the hooks have no `confirm` to compare it (decision 0147). */
  | "check"
  /** The sender left. */
  | "left"
  /** An emailed link's binding is gone, or a plain link is email-bound. */
  | "unbound"
  /** The rest are the sender's refusals: no such link, already delivered, or in use. */
  | Exclude<RefuseReason, "drop" | "turn">;

export type ReceiverEnd =
  /** RECEIPT went out. */
  | { type: "received" }
  /** DECLINE went out, or receiveFile cut a group's sender. */
  | { type: "declined" }
  /** The recipient stopped after the take. */
  | { type: "stopped" }
  | {
      type: "failed";
      /** `too-big`: a group's sender offered more than its form can hold, so the offer was declined. */
      reason:
        | "checksum"
        | "invalid"
        | "mismatch"
        | "too-big"
        | "save"
        | "outdated"
        | "peer-outdated";
    }
  | { type: "error"; problem: ReceiverProblem };

export type ReceiverEvent =
  /** A request's attempt waits for its sender: its `join` parks (decision 0074). */
  | { type: "waiting" }
  /** An attempt started, was paired, or stopped waiting for the code or for our relay. */
  | { type: "connecting" }
  /** An emailed link's gate asks for a code sent to `to`, the masked address. `asked`: a code was asked for already. */
  | { type: "verify"; to: string; asked: boolean }
  /** The server's answer to a code asked for or entered. */
  | { type: "code"; result: CodeResult }
  /** The setup stalled with our relay up, which the sender hasn't allowed (decision 0036). */
  | { type: "relay-wait" }
  /** How the browsers reached each other, once the channel opened and after each recovery. */
  | { type: "path"; path: OpenPath }
  /** The peer added the relay's TURN servers. */
  | { type: "relay-added" }
  | { type: "socket-open" }
  | { type: "socket-closed"; code: number }
  | { type: "peer-closed" };

/** One attempt, as the caller sees it. The controller sets every field. */
export type ReceiverAttempt = {
  /** Aborts when the attempt ends, is lost, or joins again. */
  readonly signal: AbortSignal;
  /** Set once the data channel opened; signaling problems no longer matter then. */
  readonly channelOpen: boolean;
  /** The sender refused our relay for this attempt, as the server's `joined` said. */
  readonly relayRefused: boolean;
  /** Nothing had connected RELAY_FALLBACK_MS after the answer, and the peer had no relay to add. */
  readonly stalled?: boolean;
  /** Set once the attempt ended. Later events are ignored. */
  readonly ended: boolean;
  /** Set once the recipient accepted, or the kept part resumed, and the file started arriving. */
  readonly receiving: boolean;
  /** Set once the channel opened with a part an earlier attempt kept, until a different offer discards it. */
  readonly resuming?: boolean;
  /** Set once the recipient said the numbers differ. */
  readonly saidDiffers?: boolean;
  /** Whether this is the latest attempt and it hasn't ended. */
  current(): boolean;
  /** Ends the attempt, unless it isn't current. `linger` keeps the peer up for a moment, for DECLINE or RECEIPT. */
  end(end: ReceiverEnd, linger?: boolean): void;
};

/** What the caller does with one attempt's open channel: its pickers, sinks and views. */
export type ReceiverHooks = {
  /** With the sender's safety number on: whether the recipient says `number` matches. Without it, such an attempt ends with "check". */
  confirm?(number: string, signal: AbortSignal): Promise<boolean>;
  /**
   * A sink takes the offer, undefined declines it; a one-to-one request then pins the sender.
   * Called only while the attempt is current, and never for a group's offer over its cap.
   */
  offer(offer: FileOffer): Promise<Sink | undefined>;
  /** The sender offered the kept part's file again, so it continues without `offer`; `bytes` already arrived. Only while current. */
  onResume(offer: FileOffer, bytes: number): void;
  /** File bytes received and verified so far. Only while current. */
  onProgress(bytes: number): void;
  /** A request's answer, before RECEIPT (receiveFile's `check`). Pass only when the answer arrives in memory. */
  check?(blob: Blob): Promise<boolean>;
  /** RECEIPT went out, even if the attempt ended meanwhile; it then ends as received. */
  received?(result: { sha256: Uint8Array; blob: Blob | undefined }): void;
};

/** A request this page waits on (decisions 0063 and 0074). */
export type ReceiverRequest = {
  linkId: string;
  /** The request's own key pair; its public key is in the request link. */
  keys: CryptoKeyPair;
  /** The form sent to each sender (decision 0107), as FORM on every attempt. */
  fields: readonly Field[];
  /** The requester's name, which FORM carries, "" without one (decision 0145). */
  from: string;
} & (
  | {
      /** Called with each pairing's sender key once the pin took it, and with undefined once the pin is cleared. */
      onSenderKey(key: string | undefined): void;
      /** FORM asks the sender to show the connection's safety number (decision 0120). */
      number?: boolean;
      /**
       * With `number`: called with the sender key and the connection's safety number once the data
       * channel opens, and with undefined once that connection ends.
       */
      onNumber?(key: string, number: string | undefined): void;
      group?: undefined;
    }
  | {
      /** A group's link (decision 0108): one pairing, no pin. */
      group: {
        /** Once the sender's key holds. */
        onPaired(): void;
        /** When the paired page's pairing ended. */
        onEnded(): void;
        /** Instead of `onEnded`, when the end is one every later pairing would meet (`endsGroup`). */
        onFailed(): void;
      };
    }
);

export type ReceiverControllerOptions = (
  | {
      /** A recipient link, with the server's `mark` when it was emailed. */
      link: { linkId: string; secret: string; mark?: string };
      request?: undefined;
    }
  | { request: ReceiverRequest; link?: undefined }
) & {
  /** Like wss://fidant.se/signal: each attempt opens its own client on it. */
  signalingUrl: string;
  /** Sees each message each attempt's client sends and receives, for the page's traces. */
  onMessage?: SignalingOptions["onMessage"];
  /** Makes this attempt's certificate, before it joins, so a browser that can't connect never joins. */
  certificate(): Promise<RTCCertificate>;
  /** The tab's memory of the sender's grant of our relay, and of the emailed link's token. */
  session: {
    granted(): boolean;
    keepGrant(): void;
    token(): string | undefined;
    keepToken(token: string | undefined): void;
  };
  onEvent(event: ReceiverEvent): void;
  /** The data channel opened on the current attempt: what the caller does with it while receiveFile runs. */
  receive(attempt: ReceiverAttempt): ReceiverHooks;
  /** The attempt ended, as the caller should show it. Not called for a group's end that parks again or that `onEnded` takes. */
  onEnd(end: ReceiverEnd, attempt: ReceiverAttempt): void;
  /** For tests. */
  connect?: typeof connectSignaling;
  createPeer?: typeof createRecipientPeer;
};

export type ReceiverController = {
  /** Starts a new attempt, ending the current one, with every count from 0: the page's load and Try again. */
  start(): void;
  /** The latest attempt, ended or not, until close(). */
  readonly attempt: ReceiverAttempt | undefined;
  /** Whether a part a lost connection kept waits for the next attempt. */
  readonly keeping: boolean;
  /**
   * A one-to-one request pins `key`, unless a key is pinned already: the requester answered its
   * safety number (decision 0120). Once pinned, any other sender key ends its pairing unanswered.
   */
  pin(key: string): void;
  /**
   * Clears the pin and discards a kept part, since a new sender never continues another sender's
   * file: Wait for a new sender.
   */
  unpin(): void;
  /** Asks the server to email the code, on the current attempt's socket. */
  sendCode(): void;
  /** Sends the code the recipient entered: six digits. */
  code(digits: string): void;
  /** On unmount: ends the attempt and discards a kept part, but a peer that lingers after DECLINE or RECEIPT finishes. */
  close(): void;
  /**
   * On pagehide: closes the lingering peers and sockets and the current peer at once. Unless the
   * page may come back from the back-forward cache (`persisted`), also the current socket, so the
   * server frees the attempt instead of holding it for a takeover (0033).
   */
  closeNow(persisted: boolean): void;
};

/** One attempt, as the controller sees it: every field writable, and those the caller doesn't read. */
type Attempt = { -readonly [K in keyof ReceiverAttempt]: ReceiverAttempt[K] } & {
  /** The attempt ID its `join` carries, fresh for each attempt. */
  readonly id: string;
  /** The link's secret, or on a request the one derived from this pairing's sender key. */
  secret: string;
  /** A request's sender key for this attempt, once the pin took it. */
  senderKey?: string;
  /** Set once a signal from the sender arrived, so the sender took this join. */
  heardSender: boolean;
  /** The server said the sender is gone while the file was arriving. */
  hostGone: boolean;
  /** The server said a relay is up that the sender could allow (`turn-up`). */
  relayUp?: boolean;
  /** Waiting for the sender to allow our relay: no connect timeout, and a lost peer changes nothing. */
  asking?: boolean;
  /** Set once the data channel opened with the safety number on. */
  check?: boolean;
  /**
   * Joining again once the channel was open: the sender asked for it (`refused` with `turn`), or
   * the channel is stuck on "connecting". The transfer is aborted, and its rejection, once
   * receiveFile handed back the kept part, starts the new attempt.
   */
  rejoining?: boolean;
  /** receiveFile rejected with a lost connection and the attempt waits for `host-gone`. */
  receiveFailed?: boolean;
  /** A request's join waits for its sender: from the `join` with `wait` until `joined` (decision 0074). */
  parked?: boolean;
  /** Set once the sender's offer arrived. */
  offered?: boolean;
  /** A group's sender offered more than its form can hold, so the offer was declined. */
  tooBig?: boolean;
  /** How the attempt ended, once onEnd heard it. */
  ending?: ReceiverEnd;
  signaling: SignalingClient;
  abort: AbortController;
  peer?: Peer;
  /** Set when this page sends a code; only then may a `token` answer it. */
  codeSent?: boolean;
  timers: Array<ReturnType<typeof setTimeout>>;
};

/** Whether a sink holds a bundle whose lone item is a text, which is never kept (decision 0111 point 1). */
function isText(sink: Sink): boolean {
  const entries = sink instanceof BundleSink ? sink.entries : undefined;
  return entries?.length === 1 && isTextOffer(entries[0] as BundleEntry);
}

const LOST: ReceiverEnd = { type: "error", problem: "lost" };
const SERVER: ReceiverEnd = { type: "error", problem: "server" };

export function createReceiverController(options: ReceiverControllerOptions): ReceiverController {
  const { request, session, onEvent: emit } = options;
  const linkId = (options.link ?? options.request).linkId;
  const mark = options.link?.mark;
  const group = request?.group;
  // A one-to-one request's link is the page's own: no new one to ask the sender for.
  const oneToOne = request && !request.group ? request : undefined;
  const makePeer = options.createPeer ?? createRecipientPeer;
  const connect = options.connect ?? connectSignaling;

  let latest: Attempt | undefined;
  // A group's page paired once: it handles that one pairing (decision 0118 point 4).
  let paired = false;
  // The sender granted our relay for this link: kept through `start()`, and by `session` through a reload (FID-719).
  let granted = false;
  // The recipient asked for an emailed link's code, so its step says so.
  let codeAsked = false;
  // Attempts whose peer lingers after DECLINE or RECEIPT, and the socket a group's delivered or
  // cut one holds, each with the timer that closes them. A group's page starts its next attempt
  // meanwhile, so closeNow() closes these as well as the current one. close() leaves them to their
  // timers, so RECEIPT still reaches the sender after Stop or the last submission.
  const lingering = new Map<Attempt, ReturnType<typeof setTimeout>>();
  // The part a lost connection kept, for the next attempt's receiveFile to continue.
  let kept: Resumable | undefined;
  const discard = () => {
    void kept?.sink.abort();
    kept = undefined;
  };
  // A one-to-one request's pin: the only sender key it pairs with once set (decision 0107).
  let pinned: string | undefined;
  const unpin = () => {
    pinned = undefined;
    discard();
    oneToOne?.onSenderKey(undefined);
  };

  const closePeer = (attempt: Attempt) => {
    if (attempt.peer) {
      attempt.peer.close();
      emit({ type: "peer-closed" });
    }
  };

  /**
   * Closes everything an attempt holds. `linger` keeps the peer up for a moment, and `hold`, only
   * with `linger`, the socket until the sender lets go of the link (decision 0124).
   */
  const release = (attempt: Attempt, linger = false, hold = false) => {
    const { signaling } = attempt;
    attempt.ended = true;
    attempt.abort.abort(new Error("attempt ended"));
    if (hold) {
      signaling.subscribe((message) => {
        if (message.t === "host-gone") {
          void signaling.close();
        }
      });
      // A socket that drops ends the hold: no reconnect.
      signaling.onClose(() => void signaling.close());
    } else {
      signaling.close();
    }
    if (linger) {
      lingering.set(
        attempt,
        setTimeout(() => {
          lingering.delete(attempt);
          void signaling.close();
          closePeer(attempt);
        }, DELAYS.linger),
      );
    } else {
      for (const timer of attempt.timers) {
        clearTimeout(timer);
      }
      closePeer(attempt);
    }
  };

  // `turnRestarts` counts the attempts started by `refused` with `turn` since the last start().
  // `reparks` counts a request page's parks again after a closed socket in a row. Every other
  // start, among them the park after `host-gone`, which follows a `joined`, counts from 0 again.
  const begin = (rejoins = 0, turnRestarts = 0, reparks = 0) => {
    const previous = latest;
    if (previous && !previous.ended) {
      release(previous);
    }

    // A fresh ID per attempt, so the sender's refusal can name the attempt it refuses.
    const id = encodeBase64url(crypto.getRandomValues(new Uint8Array(LINK_ID_BYTES)));
    const signaling = connect({
      url: options.signalingUrl,
      ...(options.onMessage && { onMessage: options.onMessage }),
    });
    const abort = new AbortController();
    const attempt: Attempt = {
      id,
      // A request's is derived once its sender's key arrives on each pairing.
      secret: options.link?.secret ?? "",
      signal: abort.signal,
      abort,
      signaling,
      channelOpen: false,
      heardSender: false,
      receiving: false,
      hostGone: false,
      relayRefused: false,
      ...(request && { parked: true }),
      ended: false,
      timers: [],
      current: () => current(),
      end: (end, linger) => finish(end, linger),
    };
    latest = attempt;
    emit({ type: request ? "waiting" : "connecting" });

    const current = () => latest === attempt && !attempt.ended;

    // Set before `join` is sent, so they are there when `joined` arrives.
    let signalKey: CryptoKey | undefined;
    /** This attempt's own certificate, made before it joins, so a browser that can't connect never joins. */
    let certificate: RTCCertificate | undefined;
    let opened = false;
    let joinSent = false;
    /** The token the last `join` carried, so a `starting` refusal can send the same `join` again. */
    let joinToken: string | undefined;
    // Taking this attempt back on a new socket (decision 0033). The resume token lives only here,
    // in memory: never in storage, the address or a log. Sending it uses it up.
    let resumeToken: string | undefined;
    /** From a close with a token until the server answers the `resume`: no `join` goes out meanwhile. */
    let waiting = false;
    /** The signaling client was closed for good: no `join` can go out again. */
    let signalingClosed = false;
    /** The channel got stuck on "connecting", so the new attempt counts as a rejoin, not a turn restart. */
    let stuckJoin = false;
    /** From each stall until the connection is connected again: a `join` sent then may have gone onto a dead socket. */
    const restart = createRestartWatch();

    /**
     * Starts the next attempt by itself. Every new attempt but start()'s comes through here.
     * `rejoin` counts towards MAX_REJOINS and `turn` towards MAX_TURN_RESTARTS, and past either
     * cap nothing starts and this returns false. `repark` counts a parked join's dropped socket
     * for its backoff only, `same` keeps the counts, and `park` (a group's page that never paired)
     * starts them over.
     */
    const again = (why: "rejoin" | "turn" | "repark" | "same" | "park"): boolean => {
      if (
        (why === "rejoin" && rejoins >= MAX_REJOINS) ||
        (why === "turn" && turnRestarts >= MAX_TURN_RESTARTS)
      ) {
        return false;
      }
      if (why === "park") {
        begin();
      } else {
        begin(
          rejoins + (why === "rejoin" ? 1 : 0),
          turnRestarts + (why === "turn" ? 1 : 0),
          why === "repark" ? reparks + 1 : 0,
        );
      }
      return true;
    };

    const finish = (end: ReceiverEnd, linger = false) => {
      if (!current()) {
        return;
      }
      // A one-to-one request whose connection ended before the sender's offer waits again, as after
      // `host-gone`, within both limits (decision 0131). "Lost" here is what the page shows as a lost
      // connection: an open channel, nothing arriving or resumed, and no differing numbers.
      if (
        oneToOne &&
        end.type === "error" &&
        end.problem === "lost" &&
        !attempt.saidDiffers &&
        attempt.channelOpen &&
        !attempt.receiving &&
        !attempt.resuming &&
        !attempt.offered &&
        turnRestarts < MAX_TURN_RESTARTS &&
        again("rejoin")
      ) {
        return;
      }
      // Both a delivered sender and one that receiveFile cut let go of the link; on a group, only
      // the cut ends as "declined". While `waiting`, no socket holds the pairing, so nothing to hold.
      const letsGo = end.type === "received" || end.type === "declined";
      release(attempt, linger, group !== undefined && letsGo && !attempt.hostGone && !waiting);
      // A group's page that paired is done, and its card drops it. One that hasn't parks again
      // after the busy delay, so a server that keeps failing it gets no loop without a pause.
      if (group) {
        if (!endsGroup(end)) {
          if (paired) {
            group.onEnded();
            return;
          }
          emit({ type: "waiting" });
          attempt.timers.push(setTimeout(() => latest === attempt && again("park"), DELAYS.busy));
          return;
        }
        group.onFailed();
      }
      attempt.ending = end;
      options.onEnd(end, attempt);
      if (attempt.saidDiffers || !keepsPart(end)) {
        discard();
      }
    };
    // The peer dropped, or never connected (ICE failed). If the sender's tab
    // closed, `host-gone` arrives within moments of the drop, before or after
    // it; wait for it so the end says why.
    const lost = () => {
      // While asking, the dead peer is kept until the sender answers or goes away. While joining
      // again, receiveFile's rejection starts the new attempt.
      if (!current() || keepsDeadPeer(attempt) || attempt.rejoining) {
        return;
      }
      if (attempt.saidDiffers) {
        finish({ type: "error", problem: "differs" });
        return;
      }
      if (attempt.hostGone) {
        finish({ type: "error", problem: "left" });
        return;
      }
      abort.abort(new Error("connection lost"));
      attempt.timers.push(
        setTimeout(() => {
          // A `turn` that arrived meanwhile hands the attempt to receiveFile's rejection.
          if (endsAttempt(attempt)) {
            finish(LOST);
          }
        }, DELAYS.hostGoneGrace),
      );
    };
    const dropped = () => {
      if (attempt.rejoining && current()) {
        // Only now, with the part kept: the new attempt continues it. A stuck channel isn't
        // counted in turnRestarts, which also makes the new attempt start with our relay.
        again(stuckJoin ? "rejoin" : "turn");
      } else {
        attempt.receiveFailed = true;
        lost();
      }
    };
    // Chromium has applied every open by the time a message arrives, so one that arrives while
    // readyState reads "connecting" means it stays so and nothing can be sent: join again, as
    // after `refused` with `turn` (decision 0141). Not with the sender's safety number, where a new
    // connection is another guess, nor on a group's link, whose card already parked a join that
    // takes this sender.
    const stuck = () => {
      if (attempt.check || group || rejoins >= MAX_REJOINS) {
        lost();
        return;
      }
      stuckJoin = true;
      attempt.rejoining = true;
      abort.abort(new Error("joining again"));
    };
    // A short transfer can end before the path resolves, so this checks the attempt, not current().
    const showPath = (resolved: OpenPath) => {
      if (latest === attempt) {
        emit({ type: "path", path: resolved });
      }
    };
    // Without it, a sender whose signals never arrive leaves "Connecting…" up for good.
    let connectTimer: ReturnType<typeof setTimeout> | undefined;
    const armConnectTimeout = () => {
      clearTimeout(connectTimer);
      connectTimer = setTimeout(() => {
        if (!attempt.channelOpen) {
          finish(attempt.peer ? LOST : SERVER);
        }
      }, DELAYS.connect);
      attempt.timers.push(connectTimer);
    };
    // A parked join waits for its sender with no time limit: the timeout starts at `joined`.
    if (!attempt.parked) {
      armConnectTimeout();
    }
    let offerTimer: ReturnType<typeof setTimeout> | undefined;
    const armOfferLimit = () => {
      clearTimeout(offerTimer);
      offerTimer = setTimeout(() => {
        if (!attempt.receiving) {
          finish(LOST);
        }
      }, DELAYS.offer);
      attempt.timers.push(offerTimer);
    };
    // A group's page that paired parks again only for the same sender, such as after `refused` with
    // `turn`. Its card still counts it as paired, so a sender that never comes back can't keep it.
    if (paired) {
      armOfferLimit();
    }

    const ask = () => {
      if (!opened || (!signalKey && !request) || !certificate || !current()) {
        return;
      }
      if (mark) {
        signaling.send({ t: "gate", link: linkId, mark });
      } else {
        join(undefined);
      }
    };
    const join = (token: string | undefined) => {
      joinSent = true;
      joinToken = token;
      if (!attempt.parked) {
        armConnectTimeout();
      }
      signaling.send(
        token !== undefined
          ? { t: "join", link: linkId, attempt: id, token }
          : attempt.parked
            ? { t: "join", link: linkId, attempt: id, wait: true, ...(group && { group: true }) }
            : { t: "join", link: linkId, attempt: id },
      );
    };
    if (!request) {
      void deriveSignalKey(attempt.secret, linkId).then(
        (key) => {
          signalKey = key;
          ask();
        },
        () => finish(SERVER),
      );
    }
    // finish() and ask() do nothing once a newer attempt started or this one ended.
    void options.certificate().then(
      (made) => {
        certificate = made;
        ask();
      },
      (error: unknown) => finish({ type: "error", problem: certificateProblem(error) }),
    );
    signaling.onOpen(() => {
      // Before the `resume` or `join` below, which the log reads against this socket.
      emit({ type: "socket-open" });
      if (!current()) {
        return;
      }
      opened = true;
      const action = onSocketOpen({
        channelOpen: attempt.channelOpen,
        hasToken: resumeToken !== undefined,
      });
      if (action === "resume" && resumeToken !== undefined) {
        signaling.send({ t: "resume", link: linkId, attempt: id, token: resumeToken });
        resumeToken = undefined;
      } else if (action === "ask") {
        ask();
      }
    });
    /** Goes on without a socket that can take the attempt back, as before decision 0033. */
    const without = (hasToken: boolean) => {
      // Joining again: the rejection starts the new attempt, which opens its own socket.
      if (!endsAttempt(attempt)) {
        return;
      }
      switch (
        onSocketClose({
          channelOpen: attempt.channelOpen,
          aborted: abort.signal.aborted,
          answered: attempt.peer?.answered ?? false,
          hasToken,
          parked: attempt.parked === true,
        })
      ) {
        case "resume":
          // The signaling client opens a new socket, and onOpen sends `resume` on it.
          waiting = true;
          break;
        case "close":
          // The transfer goes on without the server, which can no longer recover a dropped route.
          waiting = false;
          signalingClosed = true;
          signaling.close();
          break;
        case "lost":
          // Before the channel opened, the answer gave anyone in the middle this connection's
          // safety number, so a new one would be another guess: only the recipient's Try again makes it.
          finish(LOST);
          break;
        case "repark": {
          // Waiting for the sender has no limit, so this is no failed attempt. The old client
          // stops retrying, and the new attempt first waits the signaling client's own jittered
          // backoff (up to 1 s, doubling to 30 s), counted over the closes since the last
          // `joined`: each park opens a new client, whose own backoff starts again from nothing,
          // so a server or proxy that keeps closing the socket would get a loop without a pause.
          signalingClosed = true;
          signaling.close();
          attempt.timers.push(
            setTimeout(() => {
              if (current()) {
                again("repark");
              }
            }, DELAYS.repark(reparks)),
          );
          break;
        }
        case "restart":
          if (!again("rejoin")) {
            finish(SERVER);
          }
          break;
      }
    };
    signaling.onClose(({ code, byClient }) => {
      emit({ type: "socket-closed", code });
      // While joining again the new attempt opens its own socket.
      if (byClient || !current() || attempt.rejoining) {
        return;
      }
      if (!opened) {
        // The client retries; the connect timeout bounds the wait.
        return;
      }
      without(resumeToken !== undefined);
    });
    const channelOpened = (channel: RTCDataChannel, info: PeerOpenInfo) => {
      if (!current()) {
        return;
      }
      attempt.channelOpen = true;
      if (oneToOne) {
        attempt.timers.push(
          setTimeout(() => {
            rejoins = 0;
          }, DELAYS.steady),
        );
      }
      attempt.check = info.check;
      if (attempt.asking) {
        // ICE connected after the waiting view went up: drop the waiting text.
        emit({ type: "connecting" });
      }
      run(channel, info);
    };
    // The data channel opened: receiveFile runs the transfer, and its end ends the attempt.
    const run = (channel: RTCDataChannel, info: PeerOpenInfo) => {
      const hooks = options.receive(attempt);
      // A safety number nobody compares would pass unchecked: end before receiveFile or the kept part (0147 check 3).
      if (info.check && !hooks.confirm) {
        finish({ type: "error", problem: "check" });
        return;
      }
      // receiveFile owns the kept part from here, so this attempt's own ending can't abort it while in use.
      const resumable = kept;
      kept = undefined;
      if (resumable) {
        attempt.resuming = true;
      }
      // A Safety-number request's page compares this connection's number (decision 0120).
      const { senderKey, signal } = attempt;
      if (oneToOne?.number && oneToOne.onNumber && senderKey !== undefined) {
        const { onNumber } = oneToOne;
        void info.checkNumber.then(
          (number) => !signal.aborted && onNumber(senderKey, number),
          () => {},
        );
        signal.addEventListener("abort", () => onNumber(senderKey, undefined), { once: true });
      }
      const { confirm } = hooks;
      const confirmed =
        info.check && confirm
          ? info.checkNumber
              .then((number) => confirm(number, signal))
              .then((matches) => {
                attempt.saidDiffers = !matches;
                return matches;
              })
          : undefined;
      // A message that arrives while readyState reads "connecting" means the channel can send
      // nothing (decision 0141): join again, or end the attempt.
      channel.addEventListener(
        "message",
        () => {
          if (channel.readyState === "connecting") {
            stuck();
          }
        },
        { signal },
      );
      receiveFile({
        channel,
        maxMessageSize: info.maxMessageSize,
        secret: attempt.secret,
        attempt: id,
        signal,
        ...(confirmed && { confirm: confirmed }),
        ...(resumable && { resumable }),
        ...(request && { fields: request.fields, group: group !== undefined, from: request.from }),
        ...(oneToOne?.number && { number: true }),
        ...(hooks.check && { check: hooks.check }),
        onOffer(offer) {
          attempt.resuming = false;
          attempt.offered = true;
          if (!current()) {
            return new Promise(() => {});
          }
          // A group's submission arrives without a click, up to its cap (decisions 0108 point 2 and 0116).
          if (request && group && !takesOffer(request.fields, offer)) {
            attempt.tooBig = true;
            return Promise.resolve(undefined);
          }
          return hooks.offer(offer).then((sink) => {
            if (sink) {
              attempt.receiving = true;
              // The first take (the page's own under the cap, or Receive) pins this sender (0107, 0114, 0121).
              if (oneToOne && attempt.senderKey !== undefined && !signal.aborted) {
                pinned ??= attempt.senderKey;
              }
            }
            return sink;
          });
        },
        onResume(offer, bytes) {
          if (current()) {
            attempt.receiving = true;
            hooks.onResume(offer, bytes);
          }
        },
        onProgress(bytes) {
          if (current()) {
            hooks.onProgress(bytes);
          }
        },
      }).then(
        (result) => {
          if (result.type === "check-differs") {
            finish({ type: "error", problem: "differs" });
          } else if (attempt.tooBig) {
            finish({ type: "failed", reason: "too-big" });
          } else if (result.type === "declined") {
            finish({ type: "declined" }, true);
          } else {
            // RECEIPT went out, so its sender heard "delivered": it counts even if the attempt
            // ended meanwhile.
            hooks.received?.(result);
            finish({ type: "received" }, true);
          }
        },
        (error: unknown) => {
          const part = error instanceof ReceiveError ? error.resumable : undefined;
          // Not current(): a refusal or the grace timer can end the attempt as failed before this
          // lands. A group's submission is never resumed (decision 0108 point 3), nor a text, which
          // a bundle's manifest shows only after its META (decision 0111 point 1).
          if (
            part &&
            latest === attempt &&
            !group &&
            !attempt.saidDiffers &&
            !isText(part.sink) &&
            (!attempt.ended || (attempt.ending !== undefined && keepsPart(attempt.ending)))
          ) {
            kept = part;
          } else {
            void part?.sink.abort();
          }
          const reason = error instanceof ReceiveError ? error.reason : "connection";
          // RECEIPT went out for a mismatch: linger so it reaches the sender.
          if (reason === "checksum") {
            finish({ type: "failed", reason: "checksum" }, true);
          } else if (reason === "mismatch") {
            // A bundle that doesn't answer the form: nothing is kept, and the link serves the next sender.
            if (current() && oneToOne) {
              unpin();
            }
            finish({ type: "failed", reason: "mismatch" });
          } else if (
            reason === "invalid" ||
            reason === "save" ||
            reason === "outdated" ||
            reason === "peer-outdated"
          ) {
            finish({ type: "failed", reason });
          } else {
            // With the part kept above: a new attempt, when the attempt was joining again, continues it.
            dropped();
          }
        },
      );
    };
    const pair = (joined: JoinedMessage, key: CryptoKey, made: RTCCertificate) => {
      const withRelay = relayFromStart({
        turn: joined.turn,
        turnRestarts,
        granted: granted || session.granted(),
      });
      // TURN on an attempt a `turn` started can only come from a grant.
      if (withRelay) {
        granted = true;
        session.keepGrant();
      }
      attempt.peer = makePeer({
        signaling,
        linkId,
        attempt: id,
        signalKey: key,
        certificate: made,
        iceServers: joined.iceServers,
        relayFromStart: withRelay,
        onSetupStalled: () => {
          attempt.stalled = true;
          if (current() && waitsForRelay(attempt)) {
            attempt.asking = true;
            clearTimeout(connectTimer);
            emit({ type: "relay-wait" });
          }
        },
        onOpen: (channel, info) => {
          void info.path.then(showPath);
          channelOpened(channel, info);
        },
        onPath: showPath,
        onRelayAdded: () => emit({ type: "relay-added" }),
        // The same `join` again, token included (decision 0031). After `host-gone` it would
        // be a new pairing with the sender's new socket, so then nothing is sent.
        // False tells the peer that no `join` goes now or later (decision 0039).
        onStalled: () => {
          if (
            signalingClosed ||
            !joinsAgain({
              current: current(),
              hostGone: attempt.hostGone,
              aborted: abort.signal.aborted,
            })
          ) {
            return false;
          }
          // No socket holds the attempt yet, so the `join` waits for the server's `resume`.
          if (restart.stalled(waiting)) {
            join(joinToken);
          }
          return true;
        },
        onConnected: () => restart.connected(),
        onClose: (reason) => {
          emit({ type: "peer-closed" });
          return reason === "unsupported"
            ? finish({ type: "error", problem: "browser" })
            : reason === "outdated" || reason === "peer-outdated"
              ? finish({ type: "failed", reason })
              : lost();
        },
      });
    };
    // A request's pairing (decision 0063): from `joined` until its first `relay`, the sender's key.
    let awaitingKey: JoinedMessage | undefined;
    // From that key until the peer exists; the signals after the key wait for it, in order.
    let pairing: Promise<void> | undefined;
    const pairWith = async (own: ReceiverRequest, joined: JoinedMessage, data: string) => {
      const key = parseJobKey(data);
      let derived: { secret: string; signalKey: CryptoKey } | undefined;
      try {
        if (key) {
          const made = await deriveRequestSecret(own.keys, "recipient", linkId, key);
          derived = { secret: made, signalKey: await deriveSignalKey(made, linkId) };
        }
      } catch {
        // Not a point on the curve, or the page's own key.
      }
      if (!current() || !certificate) {
        return;
      }
      // finish() closes the socket, which ends the pairing: the sender gets no answer and no
      // ICE candidates, since no peer was made.
      if (!key || !derived) {
        finish({ type: "error", problem: "bad-key" });
        return;
      }
      if (!own.group) {
        if (!takesSender(pinned, key)) {
          finish({ type: "error", problem: "taken" });
          return;
        }
        own.onSenderKey(key);
      }
      // A group's page counts as paired only now: a sender that refuses the join, or stays hosted
      // after its submission, never sends a key, so such a pairing parks this page again after
      // the busy delay instead of having the card park a fresh join at once (decision 0118 point 4).
      if (own.group) {
        if (!paired) {
          paired = true;
          own.group.onPaired();
        }
        armOfferLimit();
      }
      attempt.senderKey = key;
      attempt.secret = derived.secret;
      signalKey = derived.signalKey;
      pair(joined, derived.signalKey, certificate);
    };
    signaling.subscribe((message) => {
      switch (message.t) {
        case "gate": {
          // Once the channel is open, a `gate` can only answer a repeated `join`, and the transfer goes on without it.
          if (
            !takesGate({
              current: current(),
              ourLink: message.link === linkId,
              channelOpen: attempt.channelOpen,
            })
          ) {
            break;
          }
          if (joinSent) {
            joinSent = false;
            session.keepToken(undefined);
            if (mark) {
              ask();
            } else {
              finish({ type: "error", problem: "unbound" });
            }
            break;
          }
          // Someone else may host this link ID now, without the code that guards the emailed one.
          if (!message.to) {
            session.keepToken(undefined);
            finish({ type: "error", problem: "unbound" });
            break;
          }
          const token = session.token();
          if (token) {
            join(token);
            break;
          }
          // Time on the code step must not use up the attempts a dropped connection gets.
          rejoins = 0;
          // The code step has no deadline; `join` arms it again.
          clearTimeout(connectTimer);
          emit({ type: "verify", to: message.to, asked: codeAsked });
          break;
        }
        case "code":
          if (current() && message.link === linkId) {
            emit({ type: "code", result: message.result });
            // The binding may be gone: the gate answers with no address if so.
            if (!joinSent && (message.result === "failed" || message.result === "expired")) {
              ask();
            }
          }
          break;
        case "token":
          if (!current() || message.link !== linkId || joinSent || !attempt.codeSent) {
            break;
          }
          attempt.codeSent = false;
          session.keepToken(message.token);
          codeAsked = false;
          emit({ type: "connecting" });
          join(message.token);
          break;
        case "joined": {
          const action = joinedAction({
            current: current(),
            ours: message.link === linkId && message.attempt === id,
            hasPeer:
              attempt.peer !== undefined || awaitingKey !== undefined || pairing !== undefined,
          });
          if (action === "ignore" || !certificate) {
            break;
          }
          if (action === "rejoin") {
            // The answer to a repeated `join`. The peer ignores one it never asked for.
            attempt.peer?.rejoined(message.iceServers);
            break;
          }
          attempt.relayRefused = !message.turn;
          if (request) {
            // Paired: the sender's key comes first, and the wait for the channel starts now.
            attempt.parked = false;
            awaitingKey = message;
            armConnectTimeout();
            emit({ type: "connecting" });
          } else if (signalKey) {
            pair(message, signalKey, certificate);
          }
          break;
        }
        case "turn-up":
          if (current() && message.link === linkId && message.attempt === id) {
            attempt.relayUp = true;
          }
          break;
        case "resume": {
          // A token arrives when the connection opened and answers each `resume`; none refuses one.
          const action = resumeAction({
            current: current(),
            ours: message.link === linkId && message.attempt === id,
            token: message.token !== undefined,
            waiting,
            restartPending: restart.pending,
          });
          if (action === "ignore") {
            break;
          }
          waiting = false;
          if (action === "refused") {
            without(false);
            break;
          }
          resumeToken = message.token;
          // The sender's page restarts ICE only when asked, so the `join` the stall wanted goes now.
          if (
            action === "keep-and-join" &&
            joinsAgain({
              current: current(),
              hostGone: attempt.hostGone,
              aborted: abort.signal.aborted,
            })
          ) {
            join(joinToken);
          }
          break;
        }
        case "relay": {
          attempt.heardSender = true;
          const route = relayRoute({
            awaitingKey: awaitingKey !== undefined,
            pairing: pairing !== undefined,
          });
          if (route === "key" && request && awaitingKey) {
            pairing = pairWith(request, awaitingKey, message.data);
            awaitingKey = undefined;
          } else if (route === "queue") {
            void pairing?.then(() => attempt.peer?.handleRelay(message.data));
          } else {
            void attempt.peer?.handleRelay(message.data);
          }
          break;
        }
        case "refused":
          // Before the channel opens, the sender allowed our relay: join again to get its
          // credentials. After, the sender can't restart ICE and asks for a new join. Checked
          // first, because the sender has signaled by then.
          if (message.reason === "turn") {
            const next = current()
              ? turnRefused(attempt, turnRestarts, MAX_TURN_RESTARTS)
              : "ignore";
            if (next === "restart") {
              granted = true;
              session.keepGrant();
              again("turn");
            } else if (next === "rejoin") {
              attempt.rejoining = true;
              if (attempt.receiveFailed) {
                // receiveFile already rejected, during lost()'s wait for `host-gone`, and the
                // caller holds its part.
                again("turn");
              } else {
                // Its rejection keeps the part and then, through dropped(), starts the new attempt.
                abort.abort(new Error("joining again"));
              }
            } else if (next === "fail") {
              finish(LOST);
            }
            break;
          }
          // A refusal after the sender's first signal means the sender gave up
          // on this attempt (its peer failed or never connected), not that the
          // link is in use or used: the sender only signals a join it took.
          // Once the channel is open, `busy` answers a repeated `join` (the server's cap, or
          // an older sender's page), and so does any refusal after `host-gone`: the sender's
          // socket is gone, so it is the server's answer to a `join` that crossed it. The
          // transfer goes on without the server. While joining again, any of them is the answer to
          // a `join` that crossed the sender's `turn`, and the rejection starts the new attempt.
          if (!takesRefusal(attempt, message.reason)) {
            break;
          }
          if (attempt.saidDiffers) {
            finish({ type: "error", problem: "differs" });
          } else if (attempt.heardSender) {
            finish(LOST);
          } else if (retriesRefusal(attempt, message.reason)) {
            // The server just started and the sender may not have hosted again yet, or another
            // page holds this request's waiting place for now.
            attempt.timers.push(
              setTimeout(
                () => {
                  if (current() && joinSent) {
                    join(joinToken);
                  }
                },
                message.reason === "busy" ? DELAYS.busy : DELAYS.starting,
              ),
            );
          } else if (oneToOne && message.reason === "busy" && kept === undefined) {
            // The sender hasn't noticed yet that the last connection dropped (decision 0131).
            attempt.timers.push(setTimeout(() => current() && again("same"), DELAYS.busy));
          } else if (message.reason !== "starting") {
            // retriesRefusal always takes `starting`.
            finish(message.reason === "drop" ? LOST : { type: "error", problem: message.reason });
          }
          break;
        case "host-gone":
          // A transfer under way can finish without the server; the peer
          // closing ends it if the sender really went away. Before that,
          // browsers can take many seconds to notice a closed tab over the
          // data channel, so trust the server. A request page waits for its sender again.
          switch (
            hostGoneAction({
              receiving: attempt.receiving,
              aborted: abort.signal.aborted,
              // A group's page ends the attempt, and finish() tells its card it ended.
              request: oneToOne !== undefined,
            })
          ) {
            case "remember":
              attempt.hostGone = true;
              break;
            case "repark":
              if (current()) {
                again("same");
              }
              break;
            case "end":
              finish({ type: "error", problem: "left" });
              break;
          }
          break;
        case "error": {
          const problem = errorProblem(attempt, message.code);
          if (problem === "oldServer") {
            finish({ type: "error", problem: "old-server" });
          } else if (problem) {
            finish(SERVER);
          }
          break;
        }
        default:
          break;
      }
    });
  };

  return {
    start: () => begin(),
    get attempt() {
      return latest;
    },
    get keeping() {
      return kept !== undefined;
    },
    pin(key) {
      if (oneToOne) {
        pinned ??= key;
      }
    },
    unpin,
    sendCode() {
      if (!latest || !mark) {
        return;
      }
      codeAsked = true;
      latest.signaling.send({ t: "send-code", link: linkId, mark });
    },
    code(digits) {
      if (!latest || !mark) {
        return;
      }
      latest.codeSent = true;
      latest.signaling.send({ t: "code", link: linkId, code: digits, mark });
    },
    close() {
      const attempt = latest;
      // An ended attempt's timers check `latest`, so they do nothing once it is cleared.
      latest = undefined;
      if (attempt && !attempt.ended) {
        release(attempt);
      }
      discard();
    },
    closeNow(persisted) {
      for (const [old, timer] of lingering) {
        clearTimeout(timer);
        void old.signaling.close();
        closePeer(old);
      }
      lingering.clear();
      const attempt = latest;
      // An ended one's peer is closed, or was lingering and closed above.
      if (attempt && !attempt.ended) {
        closePeer(attempt);
      }
      if (!persisted) {
        attempt?.signaling.close();
      }
    },
  };
}
