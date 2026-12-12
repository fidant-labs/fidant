// The CLI's recipient for a request link it made (fidant request, 0106): it parks a `join` with
// `wait` on the request's link, pairs with a sender, sends it the request's form, receives one
// file per field or, with SECRET_FORM, one secret, and saves them in the folder or, without a
// folder, hands the secret over from memory (0143). The page's attempt loop
// (packages/transfer/src/receiver-controller.ts) is the model, with the same shared guards
// (receive-guards.ts, request-pin.ts), and these differences:
//
// - The relay: node-datachannel can't take a restart-offer, so when `joined` says `turn` the peer
//   is built with TURN from the start, on every attempt. Without it, a stall with the relay up
//   only tells the requester that the sender has to allow it; the sender's `refused` with `turn`
//   then starts a new attempt, whose `joined` says `turn`.
// - Recovery (0133): once the offer is accepted, a lost connection starts a new attempt on a new
//   socket, and receiveFile continues the file from the part the old one kept, for 2 minutes from
//   the drop until new bytes arrive. Before the accept, a connection that had opened and was lost
//   parks the run again, at most 4 times in a row as on the page (0131), and a first one that never
//   opened ends it. It never sends the repeated `join` of 0031. The server's resume tokens are never kept,
//   so a dropped socket after the channel opened leaves the transfer to go on without the server.
// - The safety number (0126) is asked about only with `confirm`, which holds the answer to the
//   offer until the requester says it matches; numbers that differ end the run, since there is no
//   "Wait for a new sender". The sender's own check (0017), which a request never uses, ends a
//   request's run too.
// - With `ask` (0132) each offer that `maxSize` doesn't decline waits, before ACCEPT, until the
//   requester takes its files. A no sends DECLINE and ends the run. An answer that continues after a
//   drop is not asked about again (0133).
// - A bundle with a text in place of a file or the other way round, or with fewer items than the form
//   has fields, fails as `mismatch` before any file is made (0134 point 3, 0143 point 8).
// - The form, `fields`, has file fields only, or is SECRET_FORM. Without it it is one file labelled
//   "File" (REQUEST_FORM). It is sent on every attempt (0107).
// - The pin (0107): the sender key of the attempt in which the file is accepted, or with `confirm`
//   the one whose number matched, which can be before the offer, is the only one it pairs with from
//   then on, so only that sender can continue the files. Before that every pairing's key is taken.
// - Every answer is a bundle of one file per field (0134 point 3), read as it streams with BundleSink:
//   the CLI accepts the offer at once, or once `confirm` and `ask` said yes, and claims each file
//   under its manifest item's name, or a secret under TEXT_NAME, once the manifest arrives. They are saved only together: every one
//   is removed on every end but a checked one (`discards`).
// - With `maxSize` (0136) an offer that is clearly over it is declined, and files that only the
//   manifest shows to be over it together fail before any is made. Both end as `too-big`.
// - With `group` (0128) the run takes one submission of a group link, and whoever collects from the
//   link parks a fresh run once this one is paired, which is when the sender's key made a peer. So a
//   paired run never waits for another sender: where a one-person run would park again, it ends.
//   Only a `refused` with `turn` before the channel opens starts another attempt, for the sender
//   the server keeps for it, and a file that dropped isn't continued (0133 point 9).
//   Its sender has 120 s from each key to make its offer, and receiveFile cuts one that stalls after
//   the accept (0125). Once its files are saved, or its sender cut by receiveFile, it keeps its socket
//   until the sender lets go of the link, for at most 5 s, so the server doesn't hand that sender the
//   parked run's join (0124 point 6, 0125 point 4).
//
// With `receiveLink` it is the recipient of a send link instead (fidant receive, 0146), with these
// differences from a request's run for one person:
//
// - The link holds the secret. So the peer is made at `joined`, and there is no sender's key, no pin
//   and no form.
// - The `join` has `wait` only after the accept, so before it a dead link is answered at once.
//   `unknown`, `used`, a first `busy` and the sender's `host-gone` then end the run (`refusedLink`).
// - The bundle may hold any 1 to 10 items. A secret among them is saved, or with `showSecret` handed
//   over from memory, and no event says its name or size: totals and progress count only the files.
// - The safety number is the sender's choice (0017): the offer of a connection says whether it is on.
//   `confirm` then answers it before the sender tells anything of the files, and the answer goes to
//   the sender in a CHECK frame. Without `confirm` the run ends as `check`.
// - With the number on, each connection is one more guess for someone in the middle, who knows this
//   side's number once it has answered (`guessable`). From then on every loss ends the run, also
//   after the accept; only a `refused` with `turn` before the channel opens starts another (0146 point 8).
//
// It logs nothing. Its events carry the sender's key fingerprint, which is not secret (0071), and
// each item's name and size and the offer's `from`, which the command prints through printable().
// The request's keys, the link's secret and the derived secret stay in this process's memory.

import type { JoinedMessage, RefusedReason } from "@fidant/protocol";
import { encodeBase64url } from "@fidant/transfer/base64url";
import {
  type BundleEntry,
  BundleSink,
  MAX_ITEMS,
  maxGroupBundleBytes,
  maxTextBundleBytes,
} from "@fidant/transfer/bundle";
import type { Field } from "@fidant/transfer/form";
import { deriveSignalKey } from "@fidant/transfer/keys";
import { LINK_ID_BYTES, type Link } from "@fidant/transfer/link";
import { createRecipientPeer, type Peer, type PeerOpenInfo } from "@fidant/transfer/peer";
import {
  type FileOffer,
  GROUP_OFFER_MS,
  ReceiveError,
  type Resumable,
  receiveFile,
  type Sink,
} from "@fidant/transfer/receive-file";
import {
  errorProblem,
  hostGoneAction,
  keepsDeadPeer,
  onSocketClose,
  relayRoute,
  retriesRefusal,
  takesRefusal,
} from "@fidant/transfer/receive-guards";
import {
  deriveRequestSecret,
  keyFingerprint,
  parseJobKey,
  type Request,
} from "@fidant/transfer/request";
import { takesSender } from "@fidant/transfer/request-pin";
import {
  connectSignaling,
  retryDelay,
  type SignalingClient,
} from "@fidant/transfer/signaling-client";
import { isTextOffer, TEXT_NAME } from "@fidant/transfer/text-secret";
import { NodeRTC } from "./rtc.ts";
import { createFileSink } from "./save-file.ts";

/** Why the run ended: exit 1, though in a group most end only the submission (0128 points 5 and 6). */
export type ReceiverProblem =
  /** A server from before 0074, which can't hold a request (0084 point 8). */
  | "old-server"
  /** The server reported an error, refused the join, or never paired a sender in time. */
  | "server"
  /** The sender's key wasn't a key, or was the request's own. */
  | "bad-key"
  /** Another sender's key after the pin, which only `confirm` takes before the accept. */
  | "taken"
  /** The requester said the safety numbers differ (0126), or with a send link either side did. */
  | "differs"
  /** The sender had its own safety number on (0017): for a send link with no `confirm`, and any request. */
  | "check"
  /** The connection failed or dropped, and after the accept nothing new came in time (0133). */
  | "lost"
  /** A file couldn't be created, written or closed. */
  | "save"
  /**
   * The folder takes no file under the sender's name: every "(n)" is taken, or the file system refuses
   * it. A group's secret ends as `save` then: its name is ours, so every later one would fail too.
   */
  | "name"
  /** The rest are a send link's, before the accept. The server knows no sender for it, or the sender removed it. */
  | "unknown"
  /** The sender already delivered on the link. */
  | "used"
  /** Another recipient has the link open. */
  | "busy"
  /** The first connection never opened. */
  | "connect"
  /** The sender left. */
  | "left";

export type ReceiverEnd =
  /** The checksum matched and the files, or the secret, are at `paths`, one per field in the form's order: exit 0. */
  | { type: "saved"; paths: string[] }
  /** The checksum matched, and with no `folder` this is the secret: exit 0. */
  | { type: "saved"; secret: Uint8Array }
  /** Both at once, the files' paths in the sender's order: only from a send link with `showSecret`. */
  | { type: "saved"; paths: string[]; secret: Uint8Array }
  /**
   * receiveFile failed on the sender's data, a reply that doesn't hold what each field asks for, or
   * a version, or the files were over `maxSize` or a group's offer over its cap (`too-big`, 0136), or
   * a group's sender took too long (`too-slow`, 0125): exit 21, or with `group` only a failed
   * submission.
   */
  | {
      type: "failed";
      reason:
        | "checksum"
        | "invalid"
        | "mismatch"
        | "outdated"
        | "peer-outdated"
        | "too-big"
        | "too-slow";
    }
  | { type: "error"; problem: ReceiverProblem }
  /** The requester said no to the files (0132): exit 20. Only with `ask`, and never with `group`. */
  | { type: "declined" }
  /** stop() ended it. */
  | { type: "stopped" };

export type ReceiverEvent =
  /** A `join` went out: the request waits for a sender, or a send link's run for the server's answer. */
  | { type: "waiting" }
  /** The peer is made. For a request, a sender's key arrived and works: a group's next `join` can park. Said again after a turn restart. */
  | { type: "paired" }
  /**
   * The accepted sender's key, said at the accept, and again when `ask` takes another offer after a
   * drop, which stops --wait again. `fingerprint` is keyFingerprint's 22 characters.
   */
  | { type: "sender-key"; fingerprint: string }
  /** The same moments with a send link, whose sender has no key. */
  | { type: "accepted" }
  /** The setup stalled with our relay up, which the sender hasn't allowed. */
  | { type: "relay-wait" }
  /**
   * The manifest named the files, one per field in the form's order, and their sinks are claimed;
   * the first starts arriving. `size` is their total. Names, sizes and from are the sender's. A
   * secret's name and size are never shown (0143 point 6): with a send link they are left out here,
   * so `files` can be empty. `unmarked`: macOS's quarantine mark
   * couldn't be set on at least one of them (0136).
   */
  | {
      type: "offer";
      files: { name: string; size: number }[];
      size: number;
      from: string;
      unmarked?: true;
    }
  /** The files' bytes so far, all together, the bundle's header and any secret left out. Never said without a file. */
  | { type: "progress"; bytes: number }
  /** The accepted sender's connection dropped: the run tries to continue the file for 2 minutes (0133). */
  | { type: "dropped" }
  /** New bytes of the same file, or its end, came after `dropped`. Another file gets an `offer` instead. */
  | { type: "resumed" }
  /**
   * The checksum matched and the run will end as this. `done` still waits for the sender to close
   * the channel and, with `group`, for the socket's hold.
   */
  | Extract<ReceiverEnd, { type: "saved" }>;

/** From a drop after the accept until new bytes of the file (0133 point 3). */
export const GIVE_UP_MS = 120_000;

/** Every wait, in milliseconds; tests shorten them. */
const DELAYS = {
  /** From `joined` until the channel opens (0084 point 7). */
  connect: 30_000,
  /** In a group, from the sender's key until its offer (0125 point 1). */
  offer: GROUP_OFFER_MS,
  /** Before the same `join` after `busy` (0074), and after an attempt that never opened (0133). */
  busy: 5000,
  giveUp: GIVE_UP_MS,
  /** Before the same `join` after `starting` (0018). */
  starting: 1000,
  /** After the peer drops before the accept, for a `host-gone` that parks again, uncounted, or ends a group's run. */
  hostGoneGrace: 1000,
  /** A channel open this long starts the count of MAX_REJOINS over (0131 point 2). */
  steady: 10_000,
  /** After DECLINE or RECEIPT, for the sender to close the channel first, and in a group to let go of the link. */
  linger: 5000,
  /** For the signaling socket's close (CLOSE_WAIT_MS in sender.ts). */
  closeWait: 1000,
  /** Before parking again after the socket dropped, by how often it did in a row. */
  repark: retryDelay,
};

/** The form of a request whose requester composed none (0107). */
export const REQUEST_FORM: readonly Field[] = [{ kind: "file", label: "File" }];
/** The form of a request for a secret (0143). */
export const SECRET_FORM: readonly Field[] = [{ kind: "text", label: "Secret" }];

/** Holds a secret in memory until its checksum matched; abort() and discard() drop it. */
function memorySink() {
  const held: Uint8Array[] = [];
  const discard = async () => {
    held.length = 0;
  };
  const sink: Sink = {
    async write(chunk) {
      held.push(chunk);
    },
    async close() {
      return undefined;
    },
    abort: discard,
  };
  return { sink, discard, secret: () => Buffer.concat(held) };
}

/** What a file system answers to a name it can't take. */
const NAME_CODES = new Set(["ENAMETOOLONG", "EILSEQ", "EINVAL"]);

/** Whether createFileSink failed on the sender's name, not the folder or the disk. Its own errors, such as no free name, have no code. */
function refusesName(cause: unknown): boolean {
  const code = (cause as NodeJS.ErrnoException).code;
  return code === undefined || NAME_CODES.has(code);
}

const sizeOf = (entries: readonly BundleEntry[]) =>
  entries.reduce((sum, entry) => sum + entry.size, 0);

/** Counts the files' own bytes among a bundle's first `bytes`: neither its header nor a secret's. */
function fileCounter(bundle: number, entries: readonly BundleEntry[]) {
  const header = bundle - sizeOf(entries);
  const at = entries.findIndex(isTextOffer);
  const before = at < 0 ? Infinity : sizeOf(entries.slice(0, at));
  const secret = entries[at]?.size ?? 0;
  return (bytes: number) => {
    const items = Math.max(0, bytes - header);
    return items - Math.min(secret, Math.max(0, items - before));
  };
}

/** How many new attempts a `refused` with `turn` may start before the accept (MAX_TURN_RESTARTS in receiver-controller.ts). */
const MAX_TURN_RESTARTS = 4;

/** How many connections in a row may be lost before the accept and park the run again (MAX_REJOINS in receiver-controller.ts). */
const MAX_REJOINS = 4;

export type ReceiverOptions = {
  /** From createRequest: its link ID and key pair. */
  request: Pick<Request, "linkId" | "keys">;
  /** Where the answer goes: an existing folder the caller checked, or undefined to hold a secret in memory. */
  folder: string | undefined;
  /** The request's form: valid file fields only (0134), or SECRET_FORM (0143). By default REQUEST_FORM. */
  fields?: readonly Field[];
  /** The requester's name, which every attempt's FORM carries (0145). It must fit beside `fields`. */
  from?: string;
  /** Like wss://fidant.se/signal. */
  signalingUrl: string;
  /** Take one submission of a group link (0128): one pairing, its files up to the group's cap. */
  group?: boolean;
  /** The most bytes the files may have together (0136). Never set with `group` or SECRET_FORM: main.ts refuses it. */
  maxSize?: number;
  onEvent(event: ReceiverEvent): void;
  /**
   * Asks the requester whether the sender sees the same safety `number` (0126): FORM then asks the
   * sender to show it, and no offer is accepted before this resolves true. Called when a channel
   * opens, unless that sender's key already matched. `signal` aborts when the connection or the run
   * ends; the answer no longer counts then. It must not reject. Never set with `group`, whose links
   * have no safety number (0120).
   */
  confirm?(number: string, signal: AbortSignal): Promise<boolean>;
  /**
   * Asks the requester whether to take the offer's files (0132): no offer is accepted before this
   * resolves true, and false declines it and ends the run. Called at each offer that `maxSize`
   * doesn't decline, after `confirm`'s match. `size` is the whole bundle's, and `from` is the
   * sender's own word. `signal` and the answer are as for `confirm`. Never set with `group`, whose
   * files are saved unasked (0116 point 7).
   */
  ask?(
    offer: { fingerprint: string; size: number; from: string },
    signal: AbortSignal,
  ): Promise<boolean>;
  /** For tests. */
  connect?: (options: { url: string }) => SignalingClient;
  createPeer?: typeof createRecipientPeer;
  rtc?: typeof RTCPeerConnection;
  mark?: Parameters<typeof createFileSink>[2];
  delays?: Partial<typeof DELAYS>;
};

export type LinkOptions = Omit<
  ReceiverOptions,
  "request" | "folder" | "fields" | "group" | "maxSize" | "confirm" | "from"
> & {
  /**
   * Asks the recipient whether the sender sees the same safety `number`. Called when a channel
   * opens whose sender turned the number on (0017). Nothing of the offer is known before this
   * resolves true and the sender said so too; false tells the sender that they differ and ends the
   * run. `signal` and the answer are as for a request's. Leave it out when nobody can answer: such
   * a sender then ends the run as `check`.
   */
  confirm?: ReceiverOptions["confirm"];
  /** From a send link that the caller checked. */
  link: Pick<Link, "linkId" | "secret">;
  /** Where the files go: an existing folder the caller checked. */
  folder: string;
  /** Hold a secret in memory and hand it over in the end, instead of saving it in `folder`. */
  showSecret?: boolean;
};

export type Receiver = {
  /** Resolves once the run ended, its socket closed (or CLOSE_WAIT passed) and every file of an unsaved answer is gone. */
  done: Promise<ReceiverEnd>;
  /** Ends the run as `stopped`, unless it already ended; resolves with `done`. */
  stop(): Promise<ReceiverEnd>;
};

type Attempt = {
  id: string;
  signaling: SignalingClient;
  abort: AbortController;
  timers: ReturnType<typeof setTimeout>[];
  parked: boolean;
  opened: boolean;
  channelOpen: boolean;
  receiving: boolean;
  heardSender: boolean;
  hostGone: boolean;
  /** The socket dropped once the channel was open, and stays closed. */
  offline: boolean;
  relayUp: boolean;
  /** The sender is asked to allow our relay (`relay-wait`), so a dead peer is kept until it answers. */
  asking: boolean;
  awaitingKey?: JoinedMessage | undefined;
  pairing?: Promise<void>;
  peer?: Peer;
  secret?: string;
  senderKey?: string;
  /** The fingerprint of `senderKey`, which `claim` says at the accept. */
  fingerprint?: string;
};

/** Receives on a request link it made. */
export const receiveRequest = (options: ReceiverOptions): Receiver => receive(options);

/** Receives on a send link (0146). `ask` gets no fingerprint: "". */
export const receiveLink = (options: LinkOptions): Receiver => receive(options);

function receive(
  options:
    | (ReceiverOptions & { link?: undefined; showSecret?: undefined })
    | (LinkOptions & {
        request?: undefined;
        fields?: undefined;
        group?: undefined;
        maxSize?: undefined;
        from?: undefined;
      }),
): Receiver {
  const { link, request } = options;
  const {
    folder,
    showSecret = false,
    fields = REQUEST_FORM,
    onEvent,
    confirm,
    group = false,
    maxSize = Infinity,
  } = options;
  const asksText = fields[0]?.kind === "text";
  const linkId = link ? link.linkId : request.linkId;
  /** The largest bundle to accept: the files' own sizes come only with the manifest. */
  const maxOffer = group ? maxGroupBundleBytes(fields) : maxSize + maxTextBundleBytes(0);
  const connect = options.connect ?? connectSignaling;
  const createPeer = options.createPeer ?? createRecipientPeer;
  const rtc = options.rtc ?? NodeRTC;
  const delays = { ...DELAYS, ...options.delays };

  let pinned: string | undefined;
  let paired = false;
  /** A group's run that paired: another run may be parked on the link by now, so this one never parks again. */
  const spent = () => group && paired;
  /** An offer was accepted: from here on a lost connection doesn't end a one-person run (0133). */
  let accepted = false;
  /** Drops before the accept, up to MAX_REJOINS. A `host-gone` neither counts nor starts it over. */
  let rejoins = 0;
  /** What a dropped attempt kept, until the next one's receiveFile takes it over. */
  let kept: Resumable | undefined;
  /** Runs from a drop until new bytes arrive. */
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  /** A send link's recipient said the numbers differ: whatever ends the run now, that is why. */
  let saidDiffers = false;
  let ended = false;
  let current: Attempt | undefined;
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  /** Receives and sink claims under way: done waits for them, so no partial file outlives it. */
  const settling: Promise<unknown>[] = [];
  /**
   * Every file claimed, removed once the run ends unsaved: receiveFile drops a sink that comes
   * after its end without waiting for the file's removal, and closes the sink before RECEIPT,
   * so a run that loses the sender then still holds complete files. So does one whose next file
   * can't be made or closed. It also removes the files that wait for a new attempt.
   */
  const discards: (() => Promise<void>)[] = [];
  /** The end once the checksum matched; set when the sinks are made, which a new attempt goes on with. */
  let saved: (() => Extract<ReceiverEnd, { type: "saved" }>) | undefined;
  /** The files' own bytes among the bundle's first `bytes`, known once the manifest is in, if it names a file. */
  let fileBytes: ((bytes: number) => number) | undefined;
  let saveProblem: "save" | "name" = "save";
  /** An offer or its manifest was over the limit, which ends the run. */
  let tooBig = false;
  let resolveDone: (end: ReceiverEnd) => void = () => {};
  const done = new Promise<ReceiverEnd>((resolve) => {
    resolveDone = resolve;
  });

  /** Until the sender lets go of the link, the socket drops, or delays.linger. */
  const letsGo = (a: Attempt) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, delays.linger);
      const over = () => {
        clearTimeout(timer);
        resolve();
      };
      a.signaling.subscribe((message) => {
        if (message.t === "host-gone") {
          over();
        }
      });
      // The close that follows stops the client before it reconnects.
      a.signaling.onClose(over);
    });

  /** Closes what the attempt holds: the peer after `linger`, the socket at once or, with `hold`, once letsGo. */
  const release = async (a: Attempt, linger: Promise<void> = Promise.resolve(), hold = false) => {
    for (const timer of a.timers) {
      clearTimeout(timer);
    }
    a.abort.abort(new Error("attempt ended"));
    // Not unref'd: it keeps the process alive until the close frame is out.
    const close = () =>
      new Promise<void>((resolve) => {
        const cap = setTimeout(resolve, delays.closeWait);
        const closed = () => {
          clearTimeout(cap);
          resolve();
        };
        a.signaling.close().then(closed, closed);
      });
    const socket = hold && !a.hostGone && !a.offline ? letsGo(a).then(close) : close();
    await linger;
    a.peer?.close();
    await socket;
  };

  /** Ends the run once; `linger` holds the peer open, so DECLINE or RECEIPT reaches the sender. */
  const end = (result: ReceiverEnd, linger?: Promise<void>) => {
    if (ended) {
      return;
    }
    ended = true;
    clearTimeout(startTimer);
    clearTimeout(giveUp);
    // A delivered sender lets go of the link, and so does one cut after its accept (0125 point 4).
    const letsGoNext =
      result.type === "saved" ||
      (result.type === "failed" && result.reason === "too-slow" && !!current?.receiving);
    const hold = group && letsGoNext;
    const closing = current ? release(current, linger, hold) : Promise.resolve();
    void Promise.all([closing, ...settling])
      .then(() =>
        result.type === "saved"
          ? []
          : Promise.all(discards.map((discard) => discard().catch(() => {}))),
      )
      .then(() => resolveDone(result));
  };
  const error = (problem: ReceiverProblem) =>
    end({ type: "error", problem: saidDiffers ? "differs" : problem });

  const start = (turnRestarts: number, reparks: number) => {
    if (ended) {
      return;
    }
    /** Whether the `join` waits for a sender that isn't there. */
    const waits = !link || accepted;
    const a: Attempt = {
      id: encodeBase64url(crypto.getRandomValues(new Uint8Array(LINK_ID_BYTES))),
      signaling: connect({ url: options.signalingUrl }),
      abort: new AbortController(),
      timers: [],
      parked: waits,
      opened: false,
      channelOpen: false,
      receiving: false,
      heardSender: false,
      hostGone: false,
      offline: false,
      relayUp: false,
      asking: false,
    };
    current = a;
    const live = () => current === a && !ended;
    const later = (ms: number, run: () => void) => {
      a.timers.push(setTimeout(() => live() && run(), ms));
    };
    /** A new attempt on a new socket after `delay`; the pin, once taken, stays. */
    const again = (nextTurnRestarts: number, nextReparks: number, delay = 0) => {
      current = undefined;
      void release(a);
      startTimer = setTimeout(() => start(nextTurnRestarts, nextReparks), delay);
    };
    const join = () => {
      a.signaling.send({
        t: "join",
        link: linkId,
        attempt: a.id,
        ...(waits && { wait: true as const }),
        ...(group && { group }),
      });
    };
    /**
     * Our answer gave anyone in the middle this connection's safety number, so a new connection
     * would be another guess: the recipient has to start it (0017), with a new run.
     */
    const guessable = () => !!link && !!a.peer?.answered && a.peer.check;
    let connectTimer: ReturnType<typeof setTimeout> | undefined;
    // Without it, a sender whose signals never arrive leaves the run waiting for good.
    const armConnect = () => {
      clearTimeout(connectTimer);
      connectTimer = setTimeout(() => {
        if (live() && !a.channelOpen) {
          if (a.peer || spent() || accepted || rejoins > 0) {
            dropped();
          } else {
            error("server");
          }
        }
      }, delays.connect);
      a.timers.push(connectTimer);
    };
    if (spent()) {
      // The join after a turn refusal. If its sender left, the server parks it and says nothing.
      armConnect();
    }
    /**
     * A lost connection: starts a new attempt, or ends the run in a group, on a `guessable`
     * connection, or before the accept on a first connection that never opened or one drop too many.
     * After a drop, a connection that doesn't open counts as another: the server can list a sender
     * whose network is gone for a minute.
     */
    const dropped = () => {
      const neverOpened = !accepted && !a.channelOpen && rejoins === 0;
      if (group || guessable() || neverOpened || (!accepted && rejoins >= MAX_REJOINS)) {
        error(link && neverOpened ? "connect" : "lost");
        return;
      }
      if (!accepted) {
        // Nothing has arrived, so the run just waits for a sender again, bounded by --wait.
        rejoins++;
        again(turnRestarts, 0);
        return;
      }
      if (!kept) {
        // receiveFile still holds the part: its rejection hands it back and comes here again, or
        // ends the run when there is nothing to continue.
        a.abort.abort(new Error("connection lost"));
        return;
      }
      if (!giveUp) {
        giveUp = setTimeout(() => error("lost"), delays.giveUp);
        onEvent({ type: "dropped" });
      }
      again(0, 0, a.channelOpen ? 0 : delays.busy);
    };
    // Before the accept, the peer dropping may be the sender leaving: a `host-gone` within the grace
    // then parks again, uncounted, or ends a group's run. A submit page closes its connection before
    // it lets go of the link, so a socket closed at once has the server pair it with the next join.
    const lost = () => {
      // --wait and the other timers bound how long a dead peer is kept.
      if (!live() || keepsDeadPeer(a)) {
        return;
      }
      if (accepted) {
        dropped();
        return;
      }
      a.abort.abort(new Error("connection lost"));
      later(delays.hostGoneGrace, dropped);
    };

    /**
     * Whether the person said `number` matches, which pins a request's sender; false once the
     * attempt ended. Numbers that differ end a request's run here, and a send link's once
     * receiveFile has told the sender.
     */
    const matches = async (
      number: Promise<string>,
      ask: NonNullable<typeof confirm>,
    ): Promise<boolean> => {
      const { signal } = a.abort;
      const shown = await number;
      const same = !signal.aborted && (await ask(shown, signal));
      // Every way an attempt or the run ends aborts the signal: a late answer must pin nothing.
      if (signal.aborted) {
        return false;
      }
      if (same) {
        pinned = a.senderKey;
      } else if (link) {
        saidDiffers = true;
      } else {
        // Aborts the signal before the offer's answer is due, so no DECLINE goes out.
        error("differs");
      }
      return same;
    };

    const onOpen = (
      channel: RTCDataChannel,
      { maxMessageSize, check, checkNumber }: PeerOpenInfo,
    ) => {
      a.channelOpen = true;
      a.receiving = accepted;
      clearTimeout(connectTimer);
      later(delays.steady, () => {
        rejoins = 0;
      });
      // A set pin is this sender's key (takesSender), so its number already matched. A send link
      // has no pin, and its sender says whether there is a number.
      const asks = link ? check : !pinned;
      const matched = confirm && asks ? matches(checkNumber, confirm) : undefined;
      /** Until the sender closes the channel, or delays.linger. */
      const linger = () =>
        new Promise<void>((resolve) => {
          if (channel.readyState === "closed") {
            resolve();
            return;
          }
          const timer = setTimeout(resolve, delays.linger);
          channel.addEventListener("close", () => {
            clearTimeout(timer);
            resolve();
          });
        });
      /**
       * Claims the files the manifest names, or the memory for a secret to hand over; a reply that
       * doesn't fit the form, or whose files are over maxSize, fails before any is made.
       */
      const open = async (offer: FileOffer, entries: BundleEntry[]) => {
        // More items than fields never get here: BundleSink's `maxItems`.
        if (
          !link &&
          (entries.length < fields.length || entries.some((e) => isTextOffer(e) !== asksText))
        ) {
          throw new ReceiveError("mismatch", "the reply doesn't hold what each field asks for");
        }
        const told = link ? entries.filter((entry) => !isTextOffer(entry)) : entries;
        const size = sizeOf(told);
        if (size > maxSize) {
          tooBig = true;
          throw new ReceiveError("mismatch", "the files are over maxSize");
        }
        const files = told.map((entry) => ({ name: entry.name, size: entry.size }));
        const made: Awaited<ReturnType<typeof createFileSink>>[] = [];
        const sinks: Sink[] = [];
        let held: ReturnType<typeof memorySink> | undefined;
        for (const entry of entries) {
          const isSecret = isTextOffer(entry);
          if (folder === undefined || (isSecret && showSecret)) {
            held = memorySink();
            discards.push(held.discard);
            sinks.push(held.sink);
            continue;
          }
          if (ended) {
            // Each mark takes a moment, and the files made so far are removed anyway.
            throw new ReceiveError("connection", "the run ended");
          }
          try {
            const file = await createFileSink(
              folder,
              isSecret ? TEXT_NAME : entry.name,
              options.mark,
            );
            discards.push(file.discard);
            made.push(file);
            sinks.push(file.sink);
          } catch (cause) {
            saveProblem = refusesName(cause) && !(group && asksText) ? "name" : "save";
            throw new ReceiveError("save", cause instanceof Error ? cause.message : String(cause), {
              cause,
            });
          }
        }
        const paths = made.map((file) => file.path);
        const shown = held;
        saved = () => {
          if (!shown) {
            return { type: "saved", paths };
          }
          const secret = shown.secret();
          return paths.length > 0 ? { type: "saved", paths, secret } : { type: "saved", secret };
        };
        if (!asksText && files.length > 0) {
          // Progress, which starts with this, would tell a secret's length.
          fileBytes = fileCounter(offer.size, entries);
        }
        // The run can end while a mark is being set, and the files are then removed.
        if (!ended) {
          const unmarked = made.some((file) => file.unmarked);
          onEvent({
            type: "offer",
            files,
            size,
            from: offer.from,
            ...(unmarked && { unmarked }),
          });
        }
        return sinks;
      };
      const claim = (offer: FileOffer) => {
        // The accept: this attempt's sender is pinned (0107), if a match didn't already.
        pinned = a.senderKey;
        fileBytes = undefined;
        // Said for the sender whose files are saved, and for no one before. Another offer of the
        // pinned sender after a drop comes here again, and says it again only if `ask` took it.
        if (link && !accepted) {
          onEvent({ type: "accepted" });
        } else if (a.fingerprint && !accepted) {
          onEvent({ type: "sender-key", fingerprint: a.fingerprint });
        }
        // A host-gone from now on must not park the run again, which would lose the command's
        // --wait bound (the accept clears it) and strand the files.
        a.receiving = true;
        accepted = true;
        return new BundleSink({
          size: offer.size,
          maxItems: link ? MAX_ITEMS : fields.length,
          open: (entries) => {
            const opened = open(offer, entries);
            settling.push(opened.catch(() => {}));
            return opened;
          },
        });
      };
      const resumable = kept;
      kept = undefined;
      let resumes = false;
      /** The requester said no to the files, which ends a one-person run. */
      let declined = false;
      const receiving = receiveFile({
        channel,
        maxMessageSize,
        secret: a.secret ?? "",
        attempt: a.id,
        signal: a.abort.signal,
        ...(!link && {
          fields,
          number: !!confirm,
          group,
          ...(options.from && { from: options.from }),
        }),
        // The sender waits for our CHECK, and sends nothing of the files before it.
        ...(link && matched && { confirm: matched }),
        onOffer: async (offer) => {
          const { signal } = a.abort;
          if (matched && (!(await matched) || signal.aborted)) {
            // The attempt ended, so receiveFile sends nothing, and `claim` must not run.
            return undefined;
          }
          if (offer.size > maxOffer) {
            // Before the question: nobody is asked about a file that is declined anyway.
            tooBig = true;
            return undefined;
          }
          if (options.ask) {
            // After a drop the pinned sender can offer another file. The part of the old one is gone,
            // so until the answer the run waits as before its first accept (0133 point 4).
            accepted = false;
            a.receiving = false;
            clearTimeout(giveUp);
            giveUp = undefined;
            const { size, from } = offer;
            const save = await options.ask(
              { fingerprint: a.fingerprint ?? "", size, from },
              signal,
            );
            if (signal.aborted) {
              // As above: a late answer neither accepts nor declines.
              return undefined;
            }
            if (!save) {
              declined = true;
              return undefined;
            }
          }
          return claim(offer);
        },
        ...(resumable && { resumable }),
        onResume: () => {
          resumes = true;
        },
        // Called only after a CHUNK, at once for an attempt's first one, and after END.
        onProgress: (bytes) => {
          if (giveUp) {
            clearTimeout(giveUp);
            giveUp = undefined;
            if (resumes) {
              onEvent({ type: "resumed" });
            }
          }
          if (fileBytes) {
            onEvent({ type: "progress", bytes: fileBytes(bytes) });
          }
        },
      });
      settling.push(receiving.catch(() => {}));
      receiving.then(
        (result) => {
          if (result.type === "received" && saved) {
            if (!ended) {
              const delivered = saved();
              end(delivered, linger());
              onEvent(delivered);
            }
          } else if (declined) {
            end({ type: "declined" }, linger());
          } else if (result.type === "declined") {
            // After the accept, only a sender that stalled is declined (0125).
            end({ type: "failed", reason: tooBig ? "too-big" : "too-slow" }, linger());
          } else {
            // Either side said that the numbers differ, and the other side heard it.
            error("differs");
          }
        },
        (failure: unknown) => {
          const reason = failure instanceof ReceiveError ? failure.reason : "connection";
          if (declined) {
            // The sender left before DECLINE was out. The no still ends the run.
            end({ type: "declined" });
          } else if (tooBig) {
            // Also when the connection was lost before DECLINE was out.
            end({ type: "failed", reason: "too-big" });
          } else if (reason === "save") {
            error(saveProblem);
          } else if (reason === "connection") {
            if (accepted && live()) {
              kept = failure instanceof ReceiveError ? failure.resumable : undefined;
              if (kept) {
                dropped();
              } else {
                // Nothing to continue: END had arrived, or the last write failed.
                error("lost");
              }
            } else {
              lost();
            }
          } else {
            // RECEIPT went out for a checksum mismatch: linger so it reaches the sender.
            end({ type: "failed", reason }, reason === "checksum" ? linger() : undefined);
          }
        },
      );
    };

    /** A request's secret from the key its sender sends first, or undefined when that isn't one to take. */
    const deriveFromKey = async (data: string, { keys }: Pick<Request, "keys">) => {
      const key = parseJobKey(data);
      if (!key) {
        return undefined;
      }
      try {
        const secret = await deriveRequestSecret(keys, "recipient", linkId, key);
        return { key, secret, fingerprint: await keyFingerprint(key) };
      } catch {
        // Not a point on the curve, or the request's own key.
        return undefined;
      }
    };
    /** Makes the peer, from the link's secret or from `data`, a request's first `relay`. */
    const pairWith = async (joined: JoinedMessage, data = "") => {
      const derived = link ? undefined : await deriveFromKey(data, request);
      const secret = link?.secret ?? derived?.secret;
      const signalKey = secret === undefined ? undefined : await deriveSignalKey(secret, linkId);
      if (!live()) {
        return;
      }
      // Ending closes the socket: the sender gets no answer and no ICE candidate.
      if (secret === undefined || !signalKey) {
        error("bad-key");
        return;
      }
      if (derived) {
        if (!takesSender(pinned, derived.key)) {
          error("taken");
          return;
        }
        a.senderKey = derived.key;
        a.fingerprint = derived.fingerprint;
      }
      a.secret = secret;
      a.peer = createPeer({
        signaling: a.signaling,
        linkId,
        attempt: a.id,
        signalKey,
        iceServers: joined.iceServers,
        // It can't take the restart-offer that would add the relay later (rtc.ts).
        relayFromStart: joined.turn,
        rtc,
        onSetupStalled: () => {
          if (live() && a.relayUp && !a.channelOpen) {
            // The ask has no deadline of its own; --wait, a group's offer timer or giveUp bounds it.
            clearTimeout(connectTimer);
            a.asking = true;
            onEvent({ type: "relay-wait" });
          }
        },
        onOpen: (channel, info) => {
          if (!live()) {
            return;
          }
          if (info.check && !(link && confirm)) {
            error("check");
            return;
          }
          onOpen(channel, info);
        },
        onClose: (reason) => {
          if (!live()) {
            return;
          }
          if (reason === "outdated" || reason === "peer-outdated") {
            end({ type: "failed", reason });
          } else {
            lost();
          }
        },
      });
      paired = true;
      if (group) {
        // The wait for the sender to allow our relay included: its turn refusal starts a new one.
        later(delays.offer, () => {
          if (!a.receiving) {
            end({ type: "failed", reason: "too-slow" });
          }
        });
      }
      onEvent({ type: "paired" });
    };

    /** What a send link's refusal does before the sender's first signal, `turn` and `drop` aside, which every run takes the same way. */
    const refusedLink = (reason: Exclude<RefusedReason, "turn" | "drop">) => {
      if (reason === "starting") {
        later(delays.starting, join);
      } else if (reason === "busy" && (accepted || rejoins > 0)) {
        // The server or the sender still holds the connection that was lost. The peer was made at
        // `joined`, so the next `join` is a new attempt's.
        again(turnRestarts, 0, delays.busy);
      } else {
        error(accepted ? "lost" : reason);
      }
    };

    a.signaling.onOpen(() => {
      if (!live() || a.opened) {
        return;
      }
      a.opened = true;
      join();
      onEvent({ type: "waiting" });
    });
    a.signaling.onClose(({ byClient }) => {
      // Before the first open, the client retries by itself.
      if (byClient || !live() || !a.opened) {
        return;
      }
      const action = onSocketClose({
        channelOpen: a.channelOpen,
        aborted: a.abort.signal.aborted,
        answered: a.peer?.answered ?? false,
        hasToken: false,
        parked: a.parked,
      });
      if (action === "close") {
        // The transfer goes on without the server.
        a.offline = true;
        void a.signaling.close();
      } else if (action === "lost" || spent() || accepted) {
        dropped();
      } else {
        // Waiting has no limit but --wait, so this is no failed attempt; the backoff grows.
        again(turnRestarts, reparks + 1, delays.repark(reparks));
      }
    });
    a.signaling.subscribe((message) => {
      if (!live()) {
        return;
      }
      switch (message.t) {
        case "joined":
          // A repeated `joined` would answer a repeated `join`, which this never sends.
          if (
            message.link === linkId &&
            message.attempt === a.id &&
            !a.peer &&
            !a.awaitingKey &&
            !a.pairing
          ) {
            a.parked = false;
            if (link) {
              a.pairing = pairWith(message);
            } else {
              a.awaitingKey = message;
            }
            armConnect();
          }
          break;
        case "turn-up":
          if (message.link === linkId && message.attempt === a.id) {
            a.relayUp = true;
          }
          break;
        case "relay": {
          a.heardSender = true;
          const route = relayRoute({ awaitingKey: !!a.awaitingKey, pairing: !!a.pairing });
          if (route === "key" && a.awaitingKey) {
            a.pairing = pairWith(a.awaitingKey, message.data);
            a.awaitingKey = undefined;
          } else if (route === "queue") {
            void a.pairing?.then(() => a.peer?.handleRelay(message.data));
          } else {
            void a.peer?.handleRelay(message.data);
          }
          break;
        }
        case "refused":
          if (message.reason === "turn") {
            // Before the channel opens the sender allowed our relay; after, its connection dropped.
            if (!accepted && !a.channelOpen && turnRestarts < MAX_TURN_RESTARTS) {
              again(turnRestarts + 1, 0);
            } else {
              dropped();
            }
          } else if (!takesRefusal(a, message.reason)) {
            // The answer to a `join` that crossed the transfer, which goes on.
          } else if (message.reason === "drop" || (link && a.heardSender)) {
            // A sender signals only a join it took, so a send link's later refusal is no answer to
            // the `join`: whatever it says, the connection is lost.
            dropped();
          } else if (link) {
            refusedLink(message.reason);
          } else if (a.heardSender || spent()) {
            error("lost");
          } else if ((accepted || rejoins > 0) && message.reason === "busy") {
            // The server, or the sender while it still holds the old connection: the `join` parks again.
            a.parked = true;
            a.awaitingKey = undefined;
            clearTimeout(connectTimer);
            later(delays.busy, join);
          } else if (retriesRefusal(a, message.reason)) {
            later(message.reason === "busy" ? delays.busy : delays.starting, join);
          } else {
            error(accepted ? "lost" : "server");
          }
          break;
        case "host-gone":
          switch (
            hostGoneAction({
              receiving: a.receiving,
              aborted: a.abort.signal.aborted,
              request: !group,
            })
          ) {
            case "remember":
              a.hostGone = true;
              break;
            case "repark":
              if (accepted) {
                dropped();
              } else if (link) {
                error("left");
              } else {
                again(turnRestarts, 0);
              }
              break;
            case "end":
              dropped();
              break;
          }
          break;
        case "error": {
          const problem = errorProblem(a, message.code);
          if (problem) {
            error(problem === "oldServer" ? "old-server" : "server");
          }
          break;
        }
        default:
          break;
      }
    });
  };

  start(0, 0);
  return {
    done,
    stop() {
      end({ type: "stopped" });
      return done;
    },
  };
}
