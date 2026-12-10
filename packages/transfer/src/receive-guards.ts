import type { ErrorCode, RefusedReason } from "@fidant/protocol";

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
 * that answered the sender's offer ends the attempt, and otherwise a new attempt starts.
 */
export function onSocketClose(attempt: {
  channelOpen: boolean;
  aborted: boolean;
  answered: boolean;
  hasToken: boolean;
  /** A request page's join still waits for its sender (decision 0074). */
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
 * server), and it ends the attempt once the peer dropped; before the file arrives, a request page
 * waits for its sender again, and any other page ends.
 */
export function hostGoneAction(attempt: {
  receiving: boolean;
  aborted: boolean;
  request: boolean;
}): "remember" | "repark" | "end" {
  if (attempt.receiving) {
    return attempt.aborted ? "end" : "remember";
  }
  return attempt.request ? "repark" : "end";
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
