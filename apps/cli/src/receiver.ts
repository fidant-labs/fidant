// The CLI's recipient for a request link it made (fidant request, 0106): it parks a `join` with
// `wait` on the request's link, pairs with a sender, sends it the request's form, receives one
// file per field or, with SECRET_FORM, one secret, and saves them in the folder or, without a
// folder, hands the secret over from memory (0143). Its connection runs through the page's
// controller (packages/transfer/src/receiver-controller.ts, 0147), with CLI_CAPABILITIES and
// `afterLoss: "continue"`: the controller makes the peer, derives the keys, sends every signaling
// message and starts the attempts. This file keeps the receiving half, as ReceivePage.tsx does:
// receiveFile, the files, the safety number's and the offer's questions and the pin, with the same
// shared guards (receive-guards.ts, request-pin.ts). It differs from the page in these ways:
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
//   `unknown`, `used`, a first `busy` and the sender's `host-gone` then end the run.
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

import {
  type BundleEntry,
  BundleSink,
  MAX_ITEMS,
  maxGroupBundleBytes,
  maxTextBundleBytes,
} from "@fidant/transfer/bundle";
import type { Field } from "@fidant/transfer/form";
import type { Link } from "@fidant/transfer/link";
import type { PeerOpenInfo } from "@fidant/transfer/peer";
import {
  type FileOffer,
  ReceiveError,
  type Resumable,
  receiveFile,
  type Sink,
} from "@fidant/transfer/receive-file";
import {
  type ReceiverEnd as ControllerEnd,
  createReceiverController,
  type OpenedAttempt as ReceiverAttempt,
  type ReceiverCapability,
  type ReceiverControllerOptions,
} from "@fidant/transfer/receiver-controller";
import { keyFingerprint, type Request } from "@fidant/transfer/request";
import { takesSender } from "@fidant/transfer/request-pin";
import type { SignalingClient } from "@fidant/transfer/signaling-client";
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

/** From a drop after the accept until new bytes of the file (0133 point 3): passed to the controller as `delays.giveUp`, so the
 * "Trying to continue" text and the wait are one value (tests may override it through `delays`). */
export const GIVE_UP_MS = 120_000;

/**
 * What the CLI asks the shared receiver controller for beyond the basic transfer: nothing. No
 * "restarts": node-datachannel can't restart ICE (rtc.ts). No "email": `fidant receive` takes no
 * emailed link. parity.test.ts checks the receive page against it and the gaps in parity.ts.
 */
export const CLI_CAPABILITIES: ReceiverCapability[] = [];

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
  createPeer?: ReceiverControllerOptions["createPeer"];
  rtc?: typeof RTCPeerConnection;
  mark?: Parameters<typeof createFileSink>[2];
  /** Every wait, in milliseconds, as the controller names them; tests shorten them. */
  delays?: ReceiverControllerOptions["delays"];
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
/** Receives on a request link it made. */
export const receiveRequest = (options: ReceiverOptions): Receiver => receive(options);

/** Receives on a send link (0146). `ask` gets no fingerprint: "". */
export const receiveLink = (options: LinkOptions): Receiver => receive(options);

/** What the controller's end of an attempt is in the CLI's words, when this file didn't end it itself. */
function endOf(end: ControllerEnd): ReceiverEnd {
  if (end.type !== "error") {
    // `received` never gets here: the CLI ends a received attempt itself, as `saved`.
    return end.type === "received" ? { type: "error", problem: "lost" } : end;
  }
  switch (end.problem) {
    case "certificate":
    case "browser":
    case "unbound":
      // The CLI makes no certificate and takes no emailed link.
      return { type: "error", problem: "server" };
    default:
      return { type: "error", problem: end.problem };
  }
}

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

  let pinned: string | undefined;
  /** An offer was accepted: from here on a lost connection doesn't end a one-person run (0133). */
  let accepted = false;
  /** What a dropped attempt kept, until the next one's receiveFile takes it over. */
  let kept: Resumable | undefined;
  /** A send link's recipient said the numbers differ: whatever ends the run now, that is why. */
  let saidDiffers = false;
  /** The run's end, once it ended. */
  let result: ReceiverEnd | undefined;
  /** The end this file gave the attempt it ended, which the controller's `onEnd` hands back. */
  let detail: ReceiverEnd | undefined;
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

  /** Ends the run once: done waits for every socket and lingering peer, and removes an unsaved answer's files. */
  const finishRun = (end: ReceiverEnd) => {
    if (result) {
      return;
    }
    result = end.type === "error" && saidDiffers ? { type: "error", problem: "differs" } : end;
    const settled = result;
    void Promise.all([controller.close(), ...settling])
      .then(() =>
        settled.type === "saved"
          ? []
          : Promise.all(discards.map((discard) => discard().catch(() => {}))),
      )
      .then(() => resolveDone(settled));
  };

  /**
   * Ends the run with `end` from `attempt`'s receiving half. `linger` holds the peer open, so
   * DECLINE or RECEIPT reaches the sender. A group's delivered sender lets go of the link, and so
   * does one cut after its accept (0125 point 4): the controller holds the socket for those.
   */
  const endRun = (attempt: ReceiverAttempt, end: ReceiverEnd, linger?: Promise<void>) => {
    if (result) {
      return;
    }
    if (!attempt.current()) {
      finishRun(end);
      return;
    }
    const letsGo = end.type === "failed" && end.reason === "too-slow" && attempt.receiving;
    detail = end;
    attempt.end(
      end.type === "saved"
        ? { type: "received" }
        : letsGo
          ? { type: "declined" }
          : { type: "stopped" },
      linger,
    );
  };

  /** Each attempt's sender key fingerprint, said at the accept. */
  const fingerprints = new Map<string, Promise<string>>();

  const controller = createReceiverController({
    ...(link
      ? { link: { linkId, secret: link.secret } }
      : {
          request: group
            ? {
                linkId,
                keys: request.keys,
                fields,
                from: options.from ?? "",
                // The run ends with every pairing's end: whoever collects parks a fresh one.
                group: { onPaired() {}, onEnded() {}, onFailed() {} },
              }
            : {
                linkId,
                keys: request.keys,
                fields,
                from: options.from ?? "",
                accept: (key) => takesSender(pinned, key),
                onSenderKey() {},
              },
        }),
    signalingUrl: options.signalingUrl,
    capabilities: CLI_CAPABILITIES,
    afterLoss: "continue",
    accepted: () => accepted,
    keeping: () => kept !== undefined,
    rtc: options.rtc ?? NodeRTC,
    delays: { giveUp: GIVE_UP_MS, ...options.delays },
    ...(options.connect && { connect: options.connect }),
    ...(options.createPeer && { createPeer: options.createPeer }),
    onEvent(event) {
      switch (event.type) {
        case "join":
          onEvent({ type: "waiting" });
          break;
        case "paired":
        case "relay-wait":
        case "dropped":
          onEvent({ type: event.type });
          break;
        default:
          break;
      }
    },
    // COMPAT: onOpen runs instead, until this file moves onto `receive`.
    receive: () => {
      throw new Error("onOpen runs instead");
    },
    onOpen(channel, info, attempt) {
      if (info.check && !(link && confirm)) {
        endRun(attempt, { type: "error", problem: "check" });
        return;
      }
      receiveOn(channel, info, attempt);
    },
    onEnd(end) {
      const mine = detail ?? endOf(end);
      detail = undefined;
      finishRun(mine);
    },
  });

  const receiveOn = (
    channel: RTCDataChannel,
    { maxMessageSize, check, checkNumber }: PeerOpenInfo,
    attempt: ReceiverAttempt,
  ) => {
    attempt.receiving = accepted;
    const fingerprint = attempt.senderKey
      ? (fingerprints.get(attempt.senderKey) ?? keyFingerprint(attempt.senderKey))
      : Promise.resolve("");
    if (attempt.senderKey) {
      fingerprints.set(attempt.senderKey, fingerprint);
    }

    /**
     * Whether the person said `number` matches, which pins a request's sender; false once the
     * attempt ended. Numbers that differ end a request's run here, and a send link's once
     * receiveFile has told the sender.
     */
    const matches = async (
      number: Promise<string>,
      ask: NonNullable<typeof confirm>,
    ): Promise<boolean> => {
      const { signal } = attempt;
      const shown = await number;
      const same = !signal.aborted && (await ask(shown, signal));
      // Every way an attempt or the run ends aborts the signal: a late answer must pin nothing.
      if (signal.aborted) {
        return false;
      }
      if (same) {
        pinned = attempt.senderKey;
      } else if (link) {
        saidDiffers = true;
      } else {
        // Aborts the signal before the offer's answer is due, so no DECLINE goes out.
        endRun(attempt, { type: "error", problem: "differs" });
      }
      return same;
    };

    // A set pin is this sender's key (takesSender), so its number already matched. A send link
    // has no pin, and its sender says whether there is a number.
    const asks = link ? check : !pinned;
    const matched = confirm && asks ? matches(checkNumber, confirm) : undefined;
    /** Until the sender closes the channel: the controller waits for it at most delays.linger. */
    const linger = () =>
      new Promise<void>((resolve) => {
        if (channel.readyState === "closed") {
          resolve();
          return;
        }
        channel.addEventListener("close", () => resolve());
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
        if (result) {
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
      if (!result) {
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
    const claim = (offer: FileOffer, shownKey: string) => {
      // The accept: this attempt's sender is pinned (0107), if a match didn't already.
      pinned = attempt.senderKey;
      fileBytes = undefined;
      // Said for the sender whose files are saved, and for no one before. Another offer of the
      // pinned sender after a drop comes here again, and says it again only if `ask` took it.
      if (link && !accepted) {
        onEvent({ type: "accepted" });
      } else if (shownKey && !accepted) {
        onEvent({ type: "sender-key", fingerprint: shownKey });
      }
      // A host-gone from now on must not park the run again, which would lose the command's
      // --wait bound (the accept clears it) and strand the files.
      attempt.receiving = true;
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
      secret: attempt.secret,
      attempt: attempt.id,
      signal: attempt.signal,
      ...(!link && {
        fields,
        number: !!confirm,
        group,
        ...(options.from && { from: options.from }),
      }),
      // The sender waits for our CHECK, and sends nothing of the files before it.
      ...(link && matched && { confirm: matched }),
      onOffer: async (offer) => {
        const { signal } = attempt;
        if (matched && (!(await matched) || signal.aborted)) {
          // The attempt ended, so receiveFile sends nothing, and `claim` must not run.
          return undefined;
        }
        if (offer.size > maxOffer) {
          // Before the question: nobody is asked about a file that is declined anyway.
          tooBig = true;
          return undefined;
        }
        const shownKey = await fingerprint;
        if (signal.aborted) {
          return undefined;
        }
        if (options.ask) {
          // After a drop the pinned sender can offer another file. The part of the old one is gone,
          // so until the answer the run waits as before its first accept (0133 point 4).
          accepted = false;
          attempt.receiving = false;
          attempt.progressed();
          const { size, from } = offer;
          const save = await options.ask({ fingerprint: shownKey, size, from }, signal);
          if (signal.aborted) {
            // As above: a late answer neither accepts nor declines.
            return undefined;
          }
          if (!save) {
            declined = true;
            return undefined;
          }
        }
        return claim(offer, shownKey);
      },
      ...(resumable && { resumable }),
      onResume: () => {
        resumes = true;
      },
      // Called only after a CHUNK, at once for an attempt's first one, and after END.
      onProgress: (bytes) => {
        if (attempt.progressed() && resumes) {
          onEvent({ type: "resumed" });
        }
        if (fileBytes) {
          onEvent({ type: "progress", bytes: fileBytes(bytes) });
        }
      },
    });
    settling.push(receiving.catch(() => {}));
    receiving.then(
      (received) => {
        if (received.type === "received" && saved) {
          if (!result) {
            const delivered = saved();
            endRun(attempt, delivered, linger());
            onEvent(delivered);
          }
        } else if (declined) {
          endRun(attempt, { type: "declined" }, linger());
        } else if (received.type === "declined") {
          // After the accept, only a sender that stalled is declined (0125).
          endRun(attempt, { type: "failed", reason: tooBig ? "too-big" : "too-slow" }, linger());
        } else {
          // Either side said that the numbers differ, and the other side heard it.
          endRun(attempt, { type: "error", problem: "differs" });
        }
      },
      (failure: unknown) => {
        const reason = failure instanceof ReceiveError ? failure.reason : "connection";
        if (declined) {
          // The sender left before DECLINE was out. The no still ends the run.
          endRun(attempt, { type: "declined" });
        } else if (tooBig) {
          // Also when the connection was lost before DECLINE was out.
          endRun(attempt, { type: "failed", reason: "too-big" });
        } else if (reason === "save") {
          endRun(attempt, { type: "error", problem: saveProblem });
        } else if (reason === "connection") {
          if (accepted && attempt.current()) {
            kept = failure instanceof ReceiveError ? failure.resumable : undefined;
            if (kept) {
              attempt.dropped();
            } else {
              // Nothing to continue: END had arrived, or the last write failed.
              endRun(attempt, { type: "error", problem: "lost" });
            }
          } else {
            attempt.dropped();
          }
        } else {
          // RECEIPT went out for a checksum mismatch: linger so it reaches the sender.
          endRun(attempt, { type: "failed", reason }, reason === "checksum" ? linger() : undefined);
        }
      },
    );
  };

  controller.start();
  return {
    done,
    stop() {
      finishRun({ type: "stopped" });
      return done;
    },
  };
}
