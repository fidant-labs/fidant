import type { ErrorCode, RefusedReason } from "@fidant/protocol";
import { isBundle, maxGroupBundleBytes } from "./bundle.ts";
import type { Field } from "./form.ts";
import { PeerError } from "./peer.ts";
import type { ReceiverEnd } from "./receiver-controller.ts";

// The recipient page's answers to a repeated `join` (decision 0031). Once the data channel is
// open, these keep the server's answers from ending a transfer that goes on without it.

/** The same `join` again after the peer stalled: never after `host-gone`, which would pair with the sender's new socket. */
export function joinsAgain(attempt: { current: boolean; hostGone: boolean; aborted: boolean }) {
  return attempt.current && !attempt.hostGone && !attempt.aborted;
}

/** A `gate` once the channel is open can only answer a repeated `join`. */
export function takesGate(attempt: { current: boolean; ourLink: boolean; channelOpen: boolean }) {
  return attempt.current && attempt.ourLink && !attempt.channelOpen;
}

/**
 * Once the channel is open, `busy` answers a repeated `join` (the server's cap, or an older
 * sender's page), and so does any refusal after `host-gone`. While the page is joining again
 * (the sender's `turn`, decision 0050, or a channel that can send nothing, decision 0141), every
 * other refusal is the answer to a `join` that crossed it, for example `drop` from a sender that
 * already closed: the rejection starts the new attempt, which gets the real answer. Otherwise other refusals still end the attempt.
 */
export function takesRefusal(
  attempt: { channelOpen: boolean; hostGone: boolean; rejoining?: boolean },
  reason: RefusedReason,
) {
  if (attempt.rejoining) {
    return false;
  }
  return !(attempt.channelOpen && (reason === "busy" || attempt.hostGone));
}

/**
 * Whether a failure that ends the attempt on its own (the host-gone grace timer, a socket that
 * is gone for good) may do so: not while joining again, where receiveFile's rejection starts the
 * new attempt, however long it takes to hand back the kept part.
 */
export function endsAttempt(attempt: { rejoining?: boolean }) {
  return !attempt.rejoining;
}

/** Whether a stalled attempt waits for the sender to allow our relay (decision 0036): only when the server said one is up and the channel hasn't opened. */
export function waitsForRelay(attempt: {
  relayUp?: boolean | undefined;
  channelOpen: boolean;
}): boolean {
  return attempt.relayUp === true && !attempt.channelOpen;
}

/** Whether a dead peer is kept while the sender is asked: only before the channel opens, since a late ICE connect leaves `asking` set (decision 0036). */
export function keepsDeadPeer(attempt: {
  asking?: boolean | undefined;
  channelOpen: boolean;
}): boolean {
  return attempt.asking === true && !attempt.channelOpen;
}

/**
 * What `refused` with `turn` does. Before the channel opens it means the sender allowed our relay:
 * a new attempt. Once it is open it means the sender can't restart ICE after a drop (the
 * CLI) and asks for a new join: the page ends the attempt, keeping its part, and joins again
 * as a new attempt that continues the file. With the safety number on it changes nothing once the
 * channel is open, since a new connection needs a new number, which only the recipient starts;
 * nor does a second one while the page is already joining again. Either kind counts towards `max`,
 * after which the attempt ends on the failed view. Our server forwards the message and so can
 * forge it, which is why the page stops restarting by itself.
 */
export function turnRefused(
  attempt: { channelOpen: boolean; check?: boolean | undefined; rejoining?: boolean | undefined },
  restarts: number,
  max: number,
): "ignore" | "restart" | "rejoin" | "fail" {
  if (!attempt.channelOpen) {
    return restarts < max ? "restart" : "fail";
  }
  if (attempt.check || attempt.rejoining) {
    return "ignore";
  }
  return restarts < max ? "rejoin" : "fail";
}

/**
 * Whether the recipient's peer starts with the relay's TURN servers (FID-564): only when `joined`
 * gave them and the sender granted our relay, on this attempt (one started by a `turn`) or earlier
 * on this page. A sender that allowed the relay up front also gives them on a first `joined`, and
 * that stays STUN first, so a direct route wins (decision 0019). The CLI can't add the relay
 * after a grant, so the recipient must reserve its own at once.
 */
export function relayFromStart(attempt: {
  turn: boolean;
  turnRestarts: number;
  granted: boolean;
}): boolean {
  return attempt.turn && (attempt.turnRestarts > 0 || attempt.granted);
}

/** A `joined` for this attempt pairs a new peer, or, once there is one, goes to it as the answer to a repeated `join`. */
export function joinedAction(attempt: {
  current: boolean;
  ours: boolean;
  hasPeer: boolean;
}): "ignore" | "rejoin" | "pair" {
  if (!attempt.current || !attempt.ours) {
    return "ignore";
  }
  return attempt.hasPeer ? "rejoin" : "pair";
}

// Taking the recipient's side of an attempt back on a new socket (decision 0033). The server
// gives the page a resume token once the attempt's connection opened, and a new one after each
// takeover. A token is sent at most once: sending it uses it up here, whatever the answer.

/**
 * What the page does when its signaling socket closes: take the attempt back on the next socket
 * while it holds an unsent token, otherwise as before 0033. Once the channel is open, signaling
 * is closed for good, or the attempt ends if its peer already dropped; before it opens, a peer
 * that answered the sender's offer ends the attempt where a new one would be a guess (0186), and
 * otherwise a new attempt starts.
 */
export function onSocketClose(attempt: {
  channelOpen: boolean;
  aborted: boolean;
  answered: boolean;
  hasToken: boolean;
  /** The join still waits for its sender: a request page's (0074), or a send link's (0146 and 0186). */
  parked?: boolean;
}): "resume" | "close" | "lost" | "restart" | "repark" {
  if (attempt.channelOpen && attempt.aborted) {
    return "lost";
  }
  if (attempt.hasToken && !attempt.aborted) {
    return "resume";
  }
  if (attempt.channelOpen) {
    return "close";
  }
  if (attempt.answered) {
    return "lost";
  }
  return attempt.parked ? "repark" : "restart";
}

/** What a new socket sends first: `resume` with a token, else `gate` or `join`, which never follow an open channel. */
export function onSocketOpen(attempt: {
  channelOpen: boolean;
  hasToken: boolean;
}): "resume" | "ask" | "none" {
  if (attempt.hasToken) {
    return "resume";
  }
  return attempt.channelOpen ? "none" : "ask";
}

/**
 * The server's `resume` for this attempt. One with a token is kept, replacing any earlier one;
 * if it answers this page's `resume` and a stall still waits for its restart (the connection has
 * not been connected since), the repeated `join` goes now (0031): it may have gone onto the socket
 * that died, or waited for this answer. One without a token refuses this page's `resume`.
 */
export function resumeAction(attempt: {
  current: boolean;
  ours: boolean;
  token: boolean;
  waiting: boolean;
  restartPending: boolean;
}): "ignore" | "keep" | "keep-and-join" | "refused" {
  if (!attempt.current || !attempt.ours) {
    return "ignore";
  }
  if (!attempt.token) {
    return attempt.waiting ? "refused" : "ignore";
  }
  return attempt.waiting && attempt.restartPending ? "keep-and-join" : "keep";
}

/**
 * Whether a stall's restart is still pending: from each stall until the connection reports
 * connected again, not merely until a `joined`. A stall can come before its socket's close, so
 * its `join` goes onto a socket that is already dead and no one can tell (0033).
 */
export function createRestartWatch(): {
  /** The connection stalled; true when its repeated `join` can go out now, false while waiting for a `resume`. */
  stalled(waiting: boolean): boolean;
  connected(): void;
  readonly pending: boolean;
} {
  let pending = false;
  return {
    stalled(waiting) {
      pending = true;
      return !waiting;
    },
    connected() {
      pending = false;
    },
    get pending() {
      return pending;
    },
  };
}

// A request page's join, which waits for the sender (decisions 0063 and 0074). It is parked from
// the `join` with `wait` until the server pairs it (`joined`). Waiting has no time limit, and a
// new park after a dropped socket or a gone sender is no failed attempt, so it never counts
// toward the page's rejoins.

/**
 * Whether a `refused` before any signal from the sender sends the same `join` again later: the
 * server's `starting` (decision 0018), and `busy` while parked, when another page holds the link's
 * one waiting place or the link is over its pairings for now.
 */
export function retriesRefusal(attempt: { parked?: boolean }, reason: RefusedReason): boolean {
  return reason === "starting" || (attempt.parked === true && reason === "busy");
}

/**
 * The problem an `error` from the server shows, or undefined once the channel is open. A server
 * from before 0074 answers `wait` with `bad-message` and closes the socket: joining again would
 * get the same answer, so that is the end.
 */
export function errorProblem(
  attempt: { parked?: boolean; channelOpen: boolean },
  code: ErrorCode,
): "oldServer" | "server" | undefined {
  if (attempt.channelOpen) {
    return undefined;
  }
  return attempt.parked && code === "bad-message" ? "oldServer" : "server";
}

/**
 * What `host-gone` does: remembered while the file arrives (the transfer may finish without the
 * server), and it ends the attempt once the peer dropped; before the file arrives, an attempt that
 * `waits` parks again for its sender (decisions 0074 and 0186), and any other ends.
 */
export function hostGoneAction(attempt: {
  receiving: boolean;
  aborted: boolean;
  waits: boolean;
}): "remember" | "repark" | "end" {
  if (attempt.receiving) {
    return attempt.aborted ? "end" : "remember";
  }
  return attempt.waits ? "repark" : "end";
}

/**
 * Where a `relay` goes on a request page. The job's first `relay` on each new pairing is its
 * public key (`parseJobKey`), told apart by its position only; the signals after it wait until
 * the key made the peer, so they reach it in order.
 */
export function relayRoute(attempt: {
  awaitingKey: boolean;
  pairing: boolean;
}): "key" | "queue" | "peer" {
  if (attempt.awaitingKey) {
    return "key";
  }
  return attempt.pairing ? "queue" : "peer";
}

/**
 * What the recipient shows when its certificate couldn't be made before it joins. A browser that
 * can't build a connection gets "browser", since a retry fails the same way; any other failure is
 * the browser's own, and Try again may get past it.
 */
export function certificateProblem(error: unknown): "browser" | "certificate" {
  return error instanceof PeerError && error.reason === "unsupported" ? "browser" : "certificate";
}

/**
 * Whether an end stops a group request's collecting (decision 0108 point 3): only one that every
 * later pairing would meet too, a server from before 0074, a browser that can't connect or a page
 * that needs a reload. Any other parks an unpaired page again after the busy delay.
 */
export function endsGroup(end: ReceiverEnd): boolean {
  return (
    (end.type === "error" && (end.problem === "old-server" || end.problem === "browser")) ||
    (end.type === "failed" && end.reason === "outdated")
  );
}

/**
 * Whether a request's page takes an offer without a click, on a group link (decision 0108 point 2)
 * and on a one-person link (decision 0121 point 1): a bundle no larger than maxGroupBundleBytes,
 * its texts plus at most 32 MiB of files, since it arrives in memory unasked (decision 0116 point
 * 2). It is checked against the form before RECEIPT (decision 0174 point 3).
 */
export function takesOffer(
  fields: readonly Field[],
  offer: { name: string; type: string; size: number },
): boolean {
  return isBundle(offer) && offer.size <= maxGroupBundleBytes(fields);
}

/**
 * Whether the part a lost connection kept outlives an attempt that ended so: only on an end whose
 * Try again continues it, as the receive page shows each end on its failed view, never once the
 * recipient said the numbers differ, nor on a page that needs a reload or a browser that can't
 * connect. A sender that is gone, or whose link isn't known, may only be paused. A one-to-one
 * request's page offers only a new sender once its own is gone, and that one continues nothing.
 */
export function keepsPart(end: ReceiverEnd, oneToOne: boolean): boolean {
  switch (end.type) {
    case "stopped":
      return true;
    case "failed":
      return end.reason !== "outdated" && end.reason !== "peer-outdated";
    case "error":
      return (
        (end.problem === "left" && !oneToOne) ||
        ["lost", "unknown", "bad-key", "busy", "server", "taken", "certificate", "save"].includes(
          end.problem,
        )
      );
    default:
      return false;
  }
}
