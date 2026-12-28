// The recipient's connection, which the receive page and the CLI run through (decision 0147): it runs the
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
// `receive` returns per attempt, where an end from `offer` declines it for good, as the CLI's
// question and size limit do), traces (from `onEvent` and `onMessage`), and the tab's session
// storage for the relay grant and the emailed link's token (`session`).
//
// The rules are below, told as the receive page runs them; the pure ones are in
// receive-guards.ts. Every new attempt it starts by itself goes through `again`, which holds
// the counts and their caps (MAX_REJOINS, MAX_TURN_RESTARTS, MAX_ANSWERS); only `start()` starts one
// without it.
//
// `capabilities` says what the recipient can do beyond the basic transfer. "restarts": its peer
// can restart ICE, so a stall sends the same `join` again (0031), the server's resume tokens are
// kept (0033), a grant decides the relay from the start, and the sender's `turn` once the channel
// is open joins again as a new attempt (0050). Without it (the CLI, whose node-datachannel can't
// restart ICE) none of that: the relay is used from the start exactly when `joined` says `turn`,
// and a `turn` once the channel is open is a lost connection. "email": an emailed link's `mark`
// is taken. Without a `certificate` (the CLI), the attempt joins as soon as its socket opens and
// derives a link's key at `joined`.
//
// `afterLoss` says what follows a lost connection. "ask" (the page) waits for `start()`, the
// recipient's Try again, except where the page's own rules join again. "continue" (the CLI) starts
// new attempts by itself, as `fidant request` and `fidant receive` did (0131, 0133, 0146): before
// the caller's accept (`accepted()`), one that had opened joins again, at most MAX_REJOINS times in
// a row, and a first one that never opened ends the run; after it, new attempts follow for
// `delays.giveUp` from the drop until the caller says new bytes arrived (`progressed`), with a
// link's `join` waiting for its sender. A group, and a connection whose safety number someone in
// the middle could now guess (0017), end instead. A link's sender whose own socket dropped before
// the accept is waited for in both modes (0186).
//
// It logs nothing. The link's secret, the request's keys and the derived secret stay in the memory
// of the page that made it.
//
// The rules, as the receive page runs them ("the page" is the recipient; `capabilities` and
// `afterLoss` above say where the CLI differs).
//
// One attempt (see @fidant/transfer/peer and @fidant/transfer/receive-file):
// - A browser without WebRTC ends the attempt as "browser" before anything
//   else, opening no socket. Otherwise connect to the signaling server, derive
//   the link's signal key and make this attempt's certificate. Once all three
//   are done, a plain link sends `join`. A certificate with no sha-256
//   fingerprint ends the attempt as "browser" too, and any other failure to
//   make one as "connect", so a browser that can't connect never joins: the
//   sender's card stays waiting and no safety-number attempt is used up. The
//   recipient peer takes that certificate instead of making its own. A link
//   Fidant emailed carries the server's mark (`#e.<mark>.<secret>`), and its
//   page sends `gate` with the mark first, on every attempt. Unless the server answers with the
//   masked address, the mark no longer matches a binding and the page joins
//   nothing (`unbound`). Otherwise it joins with this tab's token from
//   sessionStorage, or first asks the server to email a code and trades the
//   right code for a token. Before the channel opens, a `gate` answer to a
//   `join` is a refusal: the token is dropped and an emailed link asks `gate`
//   again; a plain link is email-bound and ends as `unbound`. Once it is open,
//   a `gate` can only answer a repeated `join` and is ignored (decision 0031).
// - The server answers `join` with `joined`, carrying this pairing's ICE
//   servers, before it tells the sender; the recipient peer is created
//   synchronously on it, so the sender's offer, which comes later on the same
//   socket, always finds a peer to answer it. Each attempt joins with a fresh
//   random attempt ID, so a sender's late refusal of an earlier attempt cannot
//   end this one.
// - `relay` goes to the peer. `refused` ends the attempt with the matching
//   message, except a `busy`, or any refusal after `host-gone`, once the
//   channel is open (decision 0031). Until the file starts arriving, `host-gone` starts a new
//   attempt whose `join` carries `wait`, since the sender may only have lost its signaling
//   connection: a sender that hosts the link again within `delays.senderBack` is paired at once, and
//   otherwise the page ends as "left" (decision 0186). From the second `host-gone` in a row with no
//   open channel between them, the new attempt first waits `delays.repark`. An emailed link ends at once: the server
//   dropped its binding with the sender's socket. A transfer under way needs the server only to recover a dropped
//   route, not to go on (the sender may only have
//   lost its signaling connection), so then `host-gone` is only remembered: if
//   the sender's tab really closed, the peer drops too (at the latest when ICE
//   consent runs out) and the drop is reported as the sender's page closing.
// - If the connection drops after the data channel opened, the peer says so
//   (onStalled) and the page sends the same `join` again on the same socket,
//   with the same attempt ID and token (decision 0031). It doesn't once the
//   attempt has ended, the transfer has stopped, the signaling client is closed
//   or `host-gone` came: joining the sender's new socket would be a new
//   pairing. The `joined` that answers goes to the peer (rejoined), which
//   restarts ICE with the sender on the same connection; its ICE servers are
//   kept nowhere else. The route shown follows the peer (onPath), but stays the
//   relay once it carried a part of what this page took (decision 0181), and
//   counts as straight only while no attempt's part ran over it or over an
//   unknown one, also after the file started over (0203). Once the
//   channel is open, the answers a repeated `join` can get instead never end
//   the transfer: `refused` with `busy` (the server's cap, or an older
//   sender's page), any `refused` after `host-gone`, a `gate`, and an older
//   server's `error`. The page names no reconnection: the progress stops, and
//   after 5 s it says that nothing new has arrived (decision 0211), until the
//   connection is back, or the peer gives up and the attempt ends as lost.
// - If the signaling socket drops before the data channel opens, a new
//   attempt starts (new socket, new attempt ID), unless this page already
//   answered the offer of a sender with the safety number on: the answer gave anyone in the middle
//   this connection's number, so every new connection would be another guess, and only
//   the recipient's "Try again" makes one, apart from those that follow `host-gone` and a grant of
//   the relay, at most MAX_ANSWERS answers in all (decision 0186). A `token` counts only as the
//   answer to a code this page sent. A socket that never opened is
//   left to the signaling client's own retries. A server that started less
//   than STARTING_MS ago may not know the sender's link yet, because the
//   sender is still reconnecting, and refuses with `starting`: the page sends
//   the same `join` again on the same socket after 1 s, and each
//   `join` re-arms the connect timeout, so the server decides when waiting
//   ends (decision 0018). `refused: unknown` ends the attempt, unless a sender took this page's
//   join before and the attempt followed by itself: then the page waits for it as after `host-gone`. So does `busy`, unless the page
//   keeps a part: the server or the sender may still hold the connection that was lost, so the page
//   joins again every 5 s, for `delays.connect` at most (decision 0186).
// - Once the connection opened, the server sends `resume` with a token for
//   this side of the attempt (decision 0033), kept only in memory and replaced
//   by each new one. While the page holds a token it has not sent, a dropped
//   signaling socket does neither of the above: the client opens a new socket,
//   which sends `resume` with the token instead of `gate` or `join`, once per
//   token. The server's `resume` with a new token gives the attempt back; if
//   the peer stalled meanwhile, its repeated `join` waited and goes now, since
//   the sender's page restarts ICE only when asked. A `resume` without a token,
//   or a drop with no unsent token, goes on as before: once the channel is
//   open, the transfer needs the server only to recover a dropped route
//   (decision 0031), so the signaling client closes and the page can no longer
//   restart ICE after a dropped route; before it opens, as above.
//   Reaching the code step resets the rejoin count (a token holder's rejoins
//   do not), and the code field survives a rejoin. A `failed` or `expired`
//   code result asks the gate again, so a binding that is gone ends as "no
//   longer works".
// - A peer or an INIT that shows the two pages run different frame versions
//   ends the attempt with which page must reload, and no Try again.
// - If the data channel hasn't opened 30 s after the
//   attempt starts, the attempt fails with "connect" (a peer exists) or
//   "server" (no `joined` yet), so "Connecting…" never stays up for good,
//   unless the page waits for our relay (below).
// - The relay is off unless the sender allows it (decision 0036). When the
//   server said a relay is up (`turn-up`) and the peer reports a stall with no
//   open channel, or that timeout finds an answered connection that isn't up
//   (decision 0166), the page stops that timeout, keeps its peer and socket and
//   says it waits for the sender to allow our relay, with no deadline (but on a
//   group's link, see below) and no Try again. `refused` with `turn` means the
//   sender allowed it: before the channel opens, a new attempt starts by
//   itself, and the page remembers the grant in the tab's session storage, so a
//   reload keeps it. An attempt after a grant, Try again's and a reload's
//   included, builds its peer with the relay's TURN servers from the start
//   (relayFromStart), since the CLI can't add the relay later; a sender that allowed the relay up
//   front still gets a STUN-first first attempt (decision 0019). A `turn` can go to a socket that
//   died, so a `joined` with TURN after a `turn-up` counts as a grant too, and so does one after an
//   attempt that had TURN on offer and whose connection failed after the answer: the connect timeout,
//   the sender's `drop` or a failed peer, not a dropped socket (decision 0186). `host-gone`,
//   any other refusal and a dropped socket end the wait as they end an
//   attempt.
// - Once the channel is open, `refused` with `turn` means a sender that can't
//   restart ICE (the CLI) lost the connection and asks for a new
//   join. Without the safety number, the page aborts the transfer, waits for
//   receiveFile to hand back the part it kept, and only then starts a new
//   attempt, which continues the file from that part. Starting it earlier would
//   throw the part away. With the safety number on it is ignored, since a new
//   connection needs a new number, which only the recipient's Try again starts.
//   Both kinds of new attempt count together, at most MAX_TURN_RESTARTS until
//   the recipient next presses a button that starts one; past that the attempt
//   ends on the failed view, keeping its part for Try again. Reaching the code
//   step doesn't reset that count, so a server that forges the message gets no
//   more connections than that without a click.
// - Chromium can leave an open channel's readyState at "connecting" for good
//   (see @fidant/transfer/channel-open): messages arrive, but nothing can be
//   sent. A message that arrives in that state makes the page join again in the
//   same way, counted with the rejoins after a dropped socket (MAX_REJOINS).
//   On a link the sender made with the safety number on, on a group's link or
//   past that count, the attempt ends as a lost connection instead (decision 0141).
// - When the data channel opens with the safety number on, the page shows the
//   number before anything about the file, and receiveFile holds the offer
//   until the recipient said it matches and the sender's page said so too.
//   Either side saying it differs ends the attempt as "differed"; "Try again"
//   makes a new connection with a new number. The recipient saying it
//   differs discards any part a lost connection kept. Once an offer on a link had the number on, a
//   later connection without it ends as "no-number" before anything about the file shows, also after
//   Try again: the sender can't turn it off on a link it made (decision 0186).
// - When the data channel opens, receiveFile runs the transfer. The offer
//   screen resolves its decision with a Sink (Receive) or undefined (Decline);
//   a one-to-one request's page resolves it itself for an answer under the cap.
//   Every transfer is a bundle (decision 0114). A group request takes it into
//   memory and reads it once it has arrived;
//   otherwise Receive, or the page itself, accepts it with a BundleSink, and its list of items, in
//   the first CHUNK, picks each item's sink (openBundle): a secret to memory, one file to a
//   save dialog, several to a folder the recipient picks, or to memory without a folder
//   picker (FID-774). Until then the first write waits, and credit with it; the attempt's end
//   rejects that wait. A save dialog whose click activation lapsed, or that was closed, waits
//   for Save or Stop, which ends the attempt as a failure. Decline gets a neutral title, and so
//   does a problem that ends the attempt before the list arrives.
//
// When an attempt ends for any reason, its signaling socket is closed: the
// server keeps a guest bound to its link until then, and a later opener would
// get "in use" instead of the sender's answer. Only a group's submission that was
// delivered or cut keeps it until the sender lets go of the link (decisions 0124 and 0125).
// After DECLINE or RECEIPT the peer stays up for a moment so that frame
// reaches the sender, which closes the channel itself. "Try again" starts a
// fresh attempt with a new socket and a new peer, and hands it the part a lost connection kept (see
// @fidant/transfer/receive-file), as does a new join after `refused` with `turn` or on a stuck channel. Only an attempt that ends on the failed view keeps it,
// and not one that ended as "differed" (keepsPart in @fidant/transfer/receive-guards).
//
// With `request`, the page waits on a request link instead (decisions 0063 and 0074). Its `join`
// carries `wait`, which the server parks until a sender hosts the link, with no connect timeout
// until `joined`; `busy` while parked joins again after 5 s, and a socket that drops
// while parked, after a growing jittered wait (`retryDelay`), or `host-gone` before the file
// arrives parks again, never counting as a rejoin. A one-to-one request whose connection ends
// before the offer parks again too, and after 5 s when the sender itself says `busy`
// (decision 0131). Each connection that ends so counts as a rejoin, not each `busy`, and a channel
// open for 10 s starts that count over, so a sender that fails the same way each time ends on
// the failed view.
// A server from before 0074 answers `wait` with `bad-message`, which ends the page. On each
// pairing the sender's first `relay` is its public key: the page derives the link secret from it
// and only then makes its peer, so the signals after it wait. A key that isn't valid, is the
// page's own or the pin refuses ends the attempt with no answer and no candidates.
//
// Every request answer is a bundle (decision 0114), and its offer lists the form's labels. A
// one-to-one request takes it as a sent bundle: the page's first take (its own under the cap
// below, or Receive), then a BundleSink with the form's fields, which fails a list of items that
// doesn't answer them as "mismatch" before openBundle, and a wrong pick once its text is in, so
// before any file is kept (decision 0174). A group request takes it into memory and checks it
// with readBundle, and its choices, before RECEIPT.
//
// A one-to-one request takes an answer no larger than maxGroupBundleBytes at its offer without a
// click (takesOffer, decision 0121), pinning its sender then, unless `holdFile` holds it (a typed
// fingerprint that doesn't match, or on a Safety-number link no "It matches" yet: decision 0120):
// then the offer shows Receive off, and the page takes it once `holdFile` turns false. Such an answer goes
// to memory, never to the save picker, and its done view lists each file with Download, which
// never clicks itself. A larger one waits for Receive, as above.
//
// A group request's page (decision 0108) passes `onSubmission`. Its `join` carries `group`, and it
// handles one pairing (decision 0118 point 4): it counts as paired, and calls `onPaired`, once its
// sender's key holds, which a sender that refuses the join never sends. It takes the submission
// at its offer without a click (takesOffer, up to maxGroupBundleBytes: decision 0116),
// decodes its texts before RECEIPT, keeps its files in memory and hands them to `onSubmission`
// once RECEIPT went out; it never keeps or resumes a part. Once paired, any ending,
// `host-gone` and `refused` `used` included, calls `onEnded` and never parks again, unless every
// later pairing would end the same way (endsGroup), which shows its problem. Before it pairs, an
// ending parks it again after 5 s. Its view changes never move focus. After a delivered
// submission the attempt keeps its socket until `host-gone`, or for 5 s, so the server
// doesn't pair the card's parked join with a sender that is leaving (decision 0124).
// Each key gives its sender GROUP_OFFER_MS to make its offer, the wait for our relay included, and
// so does each new attempt of a paired page to bring the next key; otherwise the attempt ends. After
// the offer, receiveFile cuts a sender that stalls, and the attempt ends as declined and keeps its
// socket as after a delivery (decision 0125).
// A sender whose RECEIPT was lost sends all of it again. It gets RECEIPT for that too, but an answer
// that is still its key's latest in the link's `listed` calls `repeated`, not `received` (decision 0235).

import type {
  CodeResult,
  JoinedMessage,
  RefusedReason,
  RefuseReason,
  ServerMessage,
} from "@fidant/protocol";
import { encodeBase64url } from "./base64url.ts";
import type { BundleEntry } from "./bundle.ts";
import { BundleSink } from "./bundle-sink.ts";
import type { Field } from "./form.ts";
import { deriveSignalKey } from "./keys.ts";
import { LINK_ID_BYTES } from "./link.ts";
import { createRecipientPeer, type OpenPath, type Peer, type PeerOpenInfo } from "./peer.ts";
import {
  type Arrived,
  type FileOffer,
  GROUP_OFFER_MS,
  ReceiveError,
  type Resumable,
  receiveFile,
  type Sink,
  startLimit,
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
import { answerOf, deriveRequestSecret, parseJobKey } from "./request.ts";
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
  /** For a send link's sender whose own socket dropped to host the link again (decision 0186). */
  senderBack: 15_000,
  /** A one-to-one request's channel open this long starts the count of MAX_REJOINS over (decision 0131). */
  steady: 10_000,
  /** After DECLINE or RECEIPT, for the sender to close the channel, and a group's hold (decisions 0124 and 0125). */
  linger: 5000,
  /** Before parking again after the socket dropped, by how often it did in a row. */
  repark: retryDelay,
  /** From a drop after the accept until new bytes of the file (decision 0133 point 3). */
  giveUp: 120_000,
  /** For each signaling socket's close (CLOSE_WAIT_MS in the CLI's sender.ts). */
  closeWait: 1000,
};

/** When a wait for our relay says to contact the sender: the same for every size of file. */
export const CONTACT_AFTER_MS = 60_000;

/** How many new attempts follow a socket that drops after opening, or a channel stuck on "connecting", before giving up. */
const MAX_REJOINS = 4;

/**
 * Connections of a one-to-one request, or of a link with the safety number, that sent their answer,
 * which tells the other end the number, before only `start()` makes another (decisions 0127 point 7
 * and 0186).
 */
const MAX_ANSWERS = 5;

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
  /** The sender's offer had no safety number, though an earlier one on this link did (decision 0186). */
  | "no-number"
  /** The connection failed, dropped or never opened. */
  | "lost"
  /** This attempt's certificate couldn't be made, for a reason Try again may get past. */
  | "certificate"
  /** This browser can't build a connection. */
  | "browser"
  /** The sender's safety number is on, and the hooks have no `confirm` to compare it (decision 0147). */
  | "check"
  /** The sender left. */
  | "left"
  /** With afterLoss "continue": a link's first connection never opened. */
  | "connect"
  /** On a link whose key hasn't worked yet, the sender gave up and none of its signals had opened: the link's key is probably wrong. */
  | "unreadable"
  /** The recipient's own sink couldn't save what arrived. */
  | "save"
  /** An emailed link's binding is gone, or a plain link is email-bound. */
  | "unbound"
  /** The rest are the sender's refusals: no such link, already delivered, or in use. */
  | Exclude<RefuseReason, "drop" | "turn">;

export type ReceiverEnd =
  /** RECEIPT went out, or couldn't and the hooks have `arrived`. */
  | { type: "received" }
  /** DECLINE went out, or receiveFile cut a group's sender. */
  | { type: "declined" }
  /** The recipient stopped after the take. */
  | { type: "stopped" }
  | {
      type: "failed";
      /**
       * `too-big`: the sender offered more than the recipient takes, so it got DECLINE, at the offer
       * or once the manifest showed the size (decision 0222).
       * `too-slow`: a group's paired sender sent no offer in time (decision 0125).
       */
      reason:
        | "checksum"
        | "invalid"
        | "mismatch"
        | "too-big"
        | "too-slow"
        | "outdated"
        | "peer-outdated";
    }
  /** `cause`: with `save`, the sink's own error. Its message can hold a file's path. */
  | { type: "error"; problem: ReceiverProblem; cause?: unknown };

export type ReceiverEvent =
  /** A request's attempt waits for its sender: its `join` parks (decision 0074). */
  | { type: "waiting" }
  /** An attempt started, was paired, or stopped waiting for the code or for our relay. */
  | { type: "connecting" }
  /** An emailed link's gate asks for a code sent to `to`, the masked address. `asked`: a code was asked for already. */
  | { type: "verify"; to: string; asked: boolean }
  /** The server's answer to a code asked for or entered. */
  | { type: "code"; result: CodeResult }
  /** A request's sender sent its key, so it took this join. It keeps its key while it joins again. Before the pin. */
  | { type: "sender"; key: string }
  /** The setup stalled with our relay up, which the sender hasn't allowed (decision 0036). */
  | { type: "relay-wait" }
  /** The sender allowed it before the channel opened: a new attempt with the same sender follows by itself. */
  | { type: "relay-allowed" }
  /** That wait has lasted CONTACT_AFTER_MS. */
  | { type: "relay-wait-long" }
  /** How the connection runs now, once the channel opened and whenever that may have changed; undefined when unknown. */
  | { type: "path"; path: OpenPath | undefined }
  /**
   * The route to show for the transfer, when it changes; each attempt starts with none. As `path`,
   * but once our relay carried a part of what the caller took it stays "relay", also on an attempt
   * that continues it. `straight`: the route is direct, and so was every part taken so far,
   * on every attempt.
   */
  | { type: "route"; path: OpenPath | undefined; straight: boolean }
  /** The peer added the relay's TURN servers. */
  | { type: "relay-added" }
  /** The attempt's first `join` went out. */
  | { type: "join" }
  /** A peer was made for the sender. */
  | { type: "paired" }
  /** With afterLoss "continue": a connection dropped after the accept, and new attempts follow for `delays.giveUp`. */
  | { type: "dropped" }
  /** An attempt began and opens its own socket. */
  | { type: "socket-connecting" }
  | { type: "socket-open" }
  /**
   * The attempt's socket closed or couldn't open. `retries`: the attempt still needed the server,
   * so it, or one that follows by itself, connects again. Never once the channel is open, nor, with
   * afterLoss "continue", when the close ends the run.
   */
  | { type: "socket-closed"; code: number; retries: boolean }
  | { type: "peer-closed" };

/** One attempt, as the caller sees it. The controller sets every field. */
export type ReceiverAttempt = {
  /** Aborts when the attempt ends, is lost, or joins again. */
  readonly signal: AbortSignal;
  /** Set once the data channel opened; signaling problems no longer matter then. */
  readonly channelOpen: boolean;
  /** The server's `joined` had no relay for this attempt: the sender refused it, it is down, or the pages don't name it. */
  readonly relayRefused: boolean;
  /** The setup stalled (onSetupStalled in peer.ts), or the connect timeout ran out with our relay up. */
  readonly stalled?: boolean;
  /** Set once the attempt ended. Later events are ignored. */
  readonly ended: boolean;
  /** Set once the recipient accepted, or the kept part resumed, and the file started arriving. */
  readonly receiving: boolean;
  /** Set once the channel opened with a part an earlier attempt kept, until a different offer discards it. */
  readonly resuming?: boolean;
  /** Set once the recipient said the numbers differ. */
  readonly saidDiffers?: boolean;
  /** With the sender's safety number on: true from the open channel until both said the numbers match. */
  readonly unconfirmed?: boolean;
  /** Whether this is the latest attempt and it hasn't ended. */
  current(): boolean;
  /**
   * Ends the attempt, unless it isn't current. `linger` keeps the peer up for DECLINE or RECEIPT,
   * for `delays.linger` or until the promise resolves, whichever comes first.
   */
  end(end: ReceiverEnd, linger?: boolean | Promise<void>): void;
  /** New bytes of the file arrived: stops `delays.giveUp`, and says whether it was running. */
  progressed(): boolean;
};

/** What the caller does with one attempt's open channel: its pickers, sinks and views. */
export type ReceiverHooks = {
  /** With the sender's safety number on: whether the recipient says `number` matches. Without it, such an attempt ends with "check". */
  confirm?(number: string, signal: AbortSignal): Promise<boolean>;
  /**
   * A sink takes the offer, and a one-to-one request then pins the sender; undefined declines it.
   * An end declines it too, and the attempt ends so, whether DECLINE went out or the connection
   * dropped first: the CLI's no to its question (0132) and its size limit (0136). Called only while
   * the attempt is current, and never for a group's offer over its cap.
   */
  offer(offer: FileOffer): Promise<Sink | undefined | ReceiverEnd>;
  /** The sender offered the kept part's file again, so it continues without `offer`; `bytes` already arrived. Only while current. */
  onResume(offer: FileOffer, bytes: number): void;
  /** File bytes received and verified so far. Only while current. */
  onProgress(bytes: number): void;
  /** A request's answer, before RECEIPT (receiveFile's `check`). Pass only when the answer arrives in memory. */
  check?(blob: Blob): Promise<boolean>;
  /** RECEIPT went out, even if the attempt ended meanwhile; it then ends as received. */
  received?(result: Arrived): void;
  /** In place of `received`, for an answer that equals its sender's latest on the group's link (decision 0235). */
  repeated?(): void;
  /**
   * All of it arrived and the sink closed, but the connection was lost before RECEIPT went out; the
   * attempt then ends as received (0223). Without it, and always on a group's link, such an attempt
   * ends as lost.
   */
  arrived?(result: Arrived): void;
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
        /**
         * Each sender key's latest answer that the link has listed, its checksum and name, for all
         * the link's pairings: at most MAX_SUBMISSIONS of them (decision 0235).
         */
        listed: Map<string, string>;
        /** Once the sender's key holds. */
        onPaired(): void;
        /** When the paired page's pairing ended, and how. */
        onEnded(end: ReceiverEnd): void;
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
  /** The relay URLs the pages name, for each attempt's client. */
  relayUrls: SignalingOptions["relayUrls"];
  /** Sees each message each attempt's client sends and receives, for the page's traces. */
  onMessage?: SignalingOptions["onMessage"];
  capabilities: readonly ReceiverCapability[];
  /**
   * Makes this attempt's certificate, before it joins, so a browser that can't connect never joins.
   * Without it the attempt joins once its socket opens, and the peer makes its own certificate.
   */
  certificate?: () => Promise<RTCCertificate>;
  /** The tab's memory of the sender's grant of our relay, and of the emailed link's token. */
  session?: {
    granted(): boolean;
    keepGrant(): void;
    token(): string | undefined;
    keepToken(token: string | undefined): void;
  };
  /** What follows a lost connection: "ask" (the default) or "continue". */
  afterLoss?: "ask" | "continue";
  /** With "continue": whether the recipient accepted an offer, so a loss no longer ends the run. */
  accepted?(): boolean;
  onEvent(event: ReceiverEvent): void;
  /**
   * The data channel opened on the current attempt: what the caller does with it while
   * receiveFile runs. `senderKey` is a request's sender key for this attempt. `path` resolves even
   * once the attempt ended or the controller closed, when no `path` event comes.
   */
  receive(
    attempt: ReceiverAttempt,
    senderKey: string | undefined,
    path: Promise<OpenPath | undefined>,
  ): ReceiverHooks;
  /** The attempt ended, as the caller should show it. Not called for a group's end that parks again or that `onEnded` takes. */
  onEnd(end: ReceiverEnd, attempt: ReceiverAttempt): void;
  /** Overrides some of the waits, for tests. */
  delays?: Partial<typeof DELAYS>;
  /** The RTCPeerConnection each peer is built with, for hosts without the browser's own (the CLI). */
  rtc?: typeof RTCPeerConnection;
  /** For tests. */
  connect?: typeof connectSignaling;
  createPeer?: typeof createRecipientPeer;
  /** Arms `delays.giveUp`, a group's `delays.offer` and receiveFile's group stall, and returns what stops it. For tests. */
  limit?: typeof startLimit;
};

export type ReceiverController = {
  /** Starts a new attempt, ending the current one, with every count from 0: the page's load and Try again. */
  start(): void;
  /** The latest attempt, ended or not, until close(). */
  readonly attempt: ReceiverAttempt | undefined;
  /** Whether a part a lost connection kept waits for the next attempt. */
  readonly keeping: boolean;
  /** Whether a one-to-one request's pin holds a sender key. */
  readonly pinned: boolean;
  /**
   * A one-to-one request pins `key`, unless a key is pinned already: the requester answered its
   * safety number (decision 0120). Once pinned, any other sender key ends its pairing unanswered.
   * With `matched`, the requester said it matches, and MAX_ANSWERS counts no more connections.
   */
  pin(key: string, matched: boolean): void;
  /**
   * Clears the pin and discards a kept part, since a new sender never continues another sender's
   * file: Wait for a new sender.
   */
  unpin(): void;
  /** Asks the server to email the code, on the current attempt's socket. */
  sendCode(): void;
  /** Sends the code the recipient entered: six digits. */
  code(digits: string): void;
  /**
   * On unmount: ends the attempt, but a peer that lingers after DECLINE or RECEIPT finishes.
   * Resolves once every socket, a group's hold included, and every lingering peer closed, each
   * socket's close capped by `delays.closeWait`.
   */
  close(): Promise<void>;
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
  /** Settles once the sender's latest signal was read. */
  reading?: Promise<void> | undefined;
  /** The join waits for its sender, from the `join` with `wait` until `joined`: a request's (0074), or a link's after the accept (0146) or for a sender that left (0186). */
  parked?: boolean;
  /** Set once the sender's offer arrived. */
  offered?: boolean;
  /** The offer was declined so: over a group's cap, or by the caller's `offer`. */
  declinedAs?: ReceiverEnd;
  /** Until receiveFile rejects: whether this attempt may have taken a part over our relay, or over a route that is unknown or not read. */
  mayDetour?: () => boolean;
  /** With the `arrived` hook, while the sink closes: only the caller ends the attempt until receiveFile settles. */
  closing?: boolean;
  /** How the attempt ended, once onEnd heard it. */
  ending?: ReceiverEnd;
  signaling: SignalingClient;
  abort: AbortController;
  peer?: Peer;
  /** Set when this page sends a code; only then may a `token` answer it. */
  codeSent?: boolean;
  timers: Array<ReturnType<typeof setTimeout>>;
  /** Stops a group's offer limit. */
  stopOffer?: () => void;
  /** The one close of the signaling client, once asked for. */
  socketClosed?: Promise<void>;
  peerClosed?: boolean;
};

/** Whether a sink holds a bundle whose lone item is a text, which is never kept (decision 0111 point 1). */
function isText(sink: Sink): boolean {
  const entries = sink instanceof BundleSink ? sink.entries : undefined;
  return entries?.length === 1 && isTextOffer(entries[0] as BundleEntry);
}

/** What a recipient can do beyond the basic transfer. */
export const ALL_CAPABILITIES = ["restarts", "email"] as const;
export type ReceiverCapability = (typeof ALL_CAPABILITIES)[number];

const LOST: ReceiverEnd = { type: "error", problem: "lost" };
const SERVER: ReceiverEnd = { type: "error", problem: "server" };
const isLost = (end: ReceiverEnd) => end.type === "error" && end.problem === "lost";

export function createReceiverController(options: ReceiverControllerOptions): ReceiverController {
  const { request, session, onEvent: emit } = options;
  const linkId = (options.link ?? options.request).linkId;
  const restarts = options.capabilities.includes("restarts");
  const mark = options.capabilities.includes("email") ? options.link?.mark : undefined;
  const group = request?.group;
  // A one-to-one request's link is the page's own: no new one to ask the sender for.
  const oneToOne = request && !request.group ? request : undefined;
  const makePeer = options.createPeer ?? createRecipientPeer;
  const connect = options.connect ?? connectSignaling;
  const delays = { ...DELAYS, ...options.delays };
  const limit = options.limit ?? startLimit;
  const carries = options.afterLoss === "continue";
  const accepted = () => carries && options.accepted?.() === true;

  let latest: Attempt | undefined;
  /** The server message an attempt's handler is handling now. */
  let handling: ServerMessage | undefined;
  // A group's page paired once: it handles that one pairing (decision 0118 point 4).
  let paired = false;
  // The sender granted our relay for this link: kept through `start()`, and by `session` through a reload (FID-719).
  let granted = false;
  // The server said a relay is up that the sender hasn't allowed.
  let withheld = false;
  // A send link's sender took this run's join, or had its socket drop first: it may be back in a moment.
  let met = false;
  // An offer on this link had the safety number on. The sender sets that when it makes the link, so a
  // later offer without it is someone else's: kept through `start()` (decision 0186).
  let numbered = false;
  // A peer of this link answered an offer, so the link's key is right.
  let keyWorks = false;
  // `host-gone`s in a row that found no channel open since, for the pause before the next attempt.
  let gone = 0;
  // The request's sender key the last pairing had.
  let lastKey: string | undefined;
  // What ends the wait for that sender: it is gone, or its link is busy (decision 0186).
  let seeking: { problem: "left" | "busy"; stop: () => void } | undefined;
  // The recipient asked for an emailed link's code, so its step says so.
  let codeAsked = false;
  // Ended attempts whose peer or socket hasn't closed yet: a peer that lingers after DECLINE or
  // RECEIPT, and the socket a group's delivered or cut one holds, each with what cuts their wait
  // short. A group's page starts its next attempt meanwhile, so closeNow() closes these as well as
  // the current one. close() waits for them, so RECEIPT still reaches the sender after Stop or the
  // last submission.
  const lingering = new Map<Attempt, { now(): void; closed: Promise<unknown> }>();
  // With "continue": from a drop after the accept until new bytes, and the pause before an
  // attempt that follows one that never opened.
  let giveUp: (() => void) | undefined;
  let pause: ReturnType<typeof setTimeout> | undefined;
  // The part a lost connection kept, for the next attempt's receiveFile to continue.
  let kept: Resumable | undefined;
  /** Our relay carried a part of what the caller took last, which `kept` may hold. */
  let relayed = false;
  /** Our relay, or a route that was unknown or never read, carried a part on an attempt that ended, also when the file started over since. */
  let detoured = false;
  const discard = () => {
    void kept?.sink.abort();
    kept = undefined;
  };
  // A one-to-one request's pin: the only sender key it pairs with once set (decision 0107).
  let pinned: string | undefined;
  // MAX_ANSWERS' count since `start()`, and whether a match or a take ended it.
  let answers = 0;
  let trusted = false;
  const unpin = () => {
    pinned = undefined;
    trusted = false;
    discard();
    oneToOne?.onSenderKey(undefined);
  };

  /** With "continue": ends the run with `end`, also between two attempts, where nothing holds it. */
  const endRun = (end: ReceiverEnd) => {
    const last = latest;
    if (last && !last.ended) {
      last.end(end);
    } else {
      clearTimeout(pause);
      giveUp?.();
      giveUp = undefined;
      if (last) {
        options.onEnd(end, last);
      }
    }
  };

  const stopSeeking = () => {
    seeking?.stop();
    seeking = undefined;
  };
  /** Ends the run with `problem` unless the sender takes a join within `ms`, however many attempts that takes. */
  const seek = (problem: "left" | "busy", ms: number) => {
    if (seeking?.problem !== problem) {
      stopSeeking();
      seeking = { problem, stop: limit(ms, () => endRun({ type: "error", problem })) };
    }
  };

  const closePeer = (attempt: Attempt) => {
    if (attempt.peer && !attempt.peerClosed) {
      attempt.peerClosed = true;
      attempt.peer.close();
      emit({ type: "peer-closed" });
    }
  };
  /** Closes the attempt's signaling client once, however often asked; resolves by `delays.closeWait` at the latest. */
  const closeSocket = (attempt: Attempt): Promise<void> =>
    (attempt.socketClosed ??= new Promise<void>((resolve) => {
      const cap = setTimeout(resolve, delays.closeWait);
      const closed = () => {
        clearTimeout(cap);
        resolve();
      };
      attempt.signaling.close().then(closed, closed);
    }));

  /**
   * Closes everything an attempt holds. `linger` keeps the peer up for DECLINE or RECEIPT, and
   * `hold`, only with `linger`, the socket until the sender lets go of the link (decision 0124),
   * each for `delays.linger` at most.
   */
  const release = (attempt: Attempt, linger: boolean | Promise<void> = false, hold = false) => {
    const { signaling } = attempt;
    attempt.ended = true;
    numbered ||= attempt.peer?.check === true;
    keyWorks ||= attempt.peer?.answered === true;
    attempt.abort.abort(new Error("attempt ended"));
    for (const timer of attempt.timers) {
      clearTimeout(timer);
    }
    attempt.stopOffer?.();
    // Each wait ends by its own event, delays.linger or closeNow(), whichever comes first.
    const ends: (() => void)[] = [];
    /** Runs `go` after delays.linger, or sooner through the function it returns. */
    const wait = (go: () => void) => {
      const timer = setTimeout(go, delays.linger);
      const now = () => {
        clearTimeout(timer);
        go();
      };
      ends.push(now);
      return now;
    };
    const socket = hold
      ? new Promise<void>((resolve) => {
          const go = wait(() => void closeSocket(attempt).then(resolve));
          signaling.subscribe((message) => {
            if (message.t === "host-gone") {
              go();
            }
          });
          // A socket that drops ends the hold: no reconnect.
          signaling.onClose(go);
        })
      : closeSocket(attempt);
    let peer: Promise<void> | undefined;
    if (linger) {
      peer = new Promise((resolve) => {
        const go = wait(() => {
          closePeer(attempt);
          resolve();
        });
        if (linger !== true) {
          void linger.then(go);
        }
      });
    } else {
      closePeer(attempt);
    }
    const closed = Promise.all([socket, peer]);
    lingering.set(attempt, {
      now() {
        for (const go of ends) {
          go();
        }
      },
      closed,
    });
    void closed.then(() => lingering.delete(attempt));
  };

  // `turnRestarts` counts the attempts started by `refused` with `turn` since the last start().
  // `reparks` counts a request page's parks again after a closed socket in a row. Every other
  // start, among them the park after `host-gone`, which follows a `joined`, counts from 0 again.
  // `clicked`: by start(), so a link the server doesn't know is said at once.
  const begin = (rejoins = 0, turnRestarts = 0, reparks = 0, clicked = false) => {
    clearTimeout(pause);
    const previous = latest;
    if (previous && !previous.ended) {
      release(previous);
    }
    // Its last write can still be pending, or never end.
    detoured ||= previous?.mayDetour?.() === true;

    // A fresh ID per attempt, so the sender's refusal can name the attempt it refuses.
    const id = encodeBase64url(crypto.getRandomValues(new Uint8Array(LINK_ID_BYTES)));
    const signaling = connect({
      url: options.signalingUrl,
      relayUrls: options.relayUrls,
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
      // A link's `join` waits for a sender that left (0186), and for any after the accept (0146).
      ...((request || accepted() || seeking?.problem === "left") && { parked: true }),
      ended: false,
      timers: [],
      current: () => current(),
      end: (end, linger) => finish(end, linger, true),
      progressed: () => {
        const was = giveUp !== undefined;
        giveUp?.();
        giveUp = undefined;
        return was;
      },
    };
    latest = attempt;
    /** The message whose handling began this attempt, if any. */
    const bornDuring = handling;
    emit({ type: "socket-connecting" });
    emit({ type: request ? "waiting" : "connecting" });

    const current = () => latest === attempt && !attempt.ended;
    /**
     * Whether the file is arriving. With "continue" only while the caller's accept holds, which
     * its question takes back while it asks again after a drop (0133 point 4).
     */
    const taking = () => (carries ? attempt.channelOpen && accepted() : attempt.receiving);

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
    /** What the new attempt counts as when this one is `rejoining`. */
    let rejoinAs: "turn" | "rejoin" | "same" = "turn";
    // Runs from the channel's open, and again from each reconnect after a stall, until the attempt
    // is released, its channel is lost or ICE stalls: a stalled channel still reads "open".
    let steadyTimer: ReturnType<typeof setTimeout> | undefined;
    const armSteady = () => {
      clearTimeout(steadyTimer);
      if (oneToOne || carries) {
        steadyTimer = setTimeout(() => {
          rejoins = 0;
        }, delays.steady);
        attempt.timers.push(steadyTimer);
      }
    };
    /** From each stall until the connection is connected again: a `join` sent then may have gone onto a dead socket. */
    const restart = createRestartWatch();

    /** The answered connections MAX_ANSWERS counts, this attempt's included. */
    const spent = () => {
      const guess = oneToOne ? !trusted : options.link && attempt.peer?.check;
      return answers + (guess && attempt.peer?.answered ? 1 : 0);
    };

    /**
     * Starts the next attempt by itself. Every new attempt but start()'s comes through here.
     * `rejoin` counts towards MAX_REJOINS and `turn` towards MAX_TURN_RESTARTS, and past either
     * cap nothing starts and this returns false. `repark` counts a parked join's dropped socket
     * for its backoff only, `same` keeps the counts, and `park` (a group's page that never paired)
     * starts them over. With `delay` this attempt ends now and the next starts after it. Past
     * MAX_ANSWERS the attempt ends as lost instead, and this returns true.
     */
    const again = (why: "rejoin" | "turn" | "repark" | "same" | "park", delay = 0): boolean => {
      if (
        (why === "rejoin" && rejoins >= MAX_REJOINS) ||
        (why === "turn" && turnRestarts >= MAX_TURN_RESTARTS)
      ) {
        return false;
      }
      if (spent() >= MAX_ANSWERS) {
        finish(LOST, false, true);
        return true;
      }
      answers = spent();
      const next = () =>
        why === "park"
          ? begin()
          : begin(
              rejoins + (why === "rejoin" ? 1 : 0),
              turnRestarts + (why === "turn" ? 1 : 0),
              why === "repark" ? reparks + 1 : 0,
            );
      if (delay > 0) {
        release(attempt);
        pause = setTimeout(next, delay);
      } else {
        next();
      }
      return true;
    };

    /** With "continue": what a lost connection ends the run as, or undefined when it goes on. */
    const lostEnd = (): ReceiverEnd | undefined => {
      const took = accepted();
      const neverOpened = !took && !attempt.channelOpen && rejoins === 0;
      // Our answer gave anyone in the middle this connection's safety number: a new connection
      // would be another guess, which only the recipient starts (0017, 0146 point 8).
      const guessable = !request && attempt.peer?.answered === true && attempt.peer.check === true;
      if (options.link && neverOpened) {
        return { type: "error", problem: "connect" };
      }
      const spentAll = !took && (rejoins >= MAX_REJOINS || spent() >= MAX_ANSWERS);
      return group || guessable || neverOpened || spentAll ? LOST : undefined;
    };
    /** With "continue": what follows a lost connection. */
    const carryOn = () => {
      const end = lostEnd();
      if (end) {
        finish(end, false, true);
      } else if (!accepted()) {
        // Nothing has arrived, so the run waits for a sender again (0131).
        again("rejoin");
      } else if (kept === undefined) {
        // receiveFile still holds the part: its rejection hands it back and calls dropped().
        abort.abort(new Error("connection lost"));
      } else {
        if (giveUp === undefined) {
          giveUp = limit(delays.giveUp, () => endRun(LOST));
          emit({ type: "dropped" });
        }
        // A server can list a sender whose network is gone: an attempt that never opened is
        // followed after a pause.
        again("same", attempt.channelOpen ? 0 : delays.busy);
      }
    };

    /** `final`: no new attempt follows, whatever `afterLoss` says. The caller's `end` is final. */
    const finish = (end: ReceiverEnd, linger: boolean | Promise<void> = false, final = false) => {
      if (!current() || (attempt.closing && !final)) {
        return;
      }
      if (
        carries &&
        !final &&
        (isLost(end) ||
          (end.type === "error" && end.problem === "left" && (accepted() || group !== undefined)))
      ) {
        carryOn();
        return;
      }
      // A one-to-one request whose connection ended before the sender's offer waits again, as after
      // `host-gone`, within both limits (decision 0131). "Lost" here is what the page shows as a lost
      // connection: an open channel, nothing arriving or resumed, and no differing numbers.
      if (
        !carries &&
        !final &&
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
      // A delivered sender and one that got DECLINE after ACCEPT let go of the link; on a group, only
      // a cut for stalling ends as "declined", and one for its size as "too-big" (0222). While
      // `waiting`, no socket holds the pairing, so nothing to hold, and with "continue" neither once
      // the socket dropped for good.
      const letsGo =
        end.type === "received" ||
        end.type === "declined" ||
        (end.type === "failed" && end.reason === "too-big" && attempt.receiving);
      const held = !waiting && !(carries && signalingClosed);
      release(attempt, linger, group !== undefined && letsGo && !attempt.hostGone && held);
      stopSeeking();
      attempt.ending = end;
      if (carries) {
        // A group's run ends instead of parking: whoever collects parks a fresh one.
        giveUp?.();
        giveUp = undefined;
        options.onEnd(end, attempt);
        if (attempt.saidDiffers || !keepsPart(end, oneToOne !== undefined)) {
          discard();
        }
        return;
      }
      // A group's page that paired is done, and its card drops it. One that hasn't parks again
      // after the busy delay, so a server that keeps failing it gets no loop without a pause.
      if (group) {
        if (!endsGroup(end)) {
          if (paired) {
            group.onEnded(end);
            return;
          }
          emit({ type: "waiting" });
          attempt.timers.push(setTimeout(() => latest === attempt && again("park"), delays.busy));
          return;
        }
        group.onFailed();
      }
      options.onEnd(end, attempt);
      if (attempt.saidDiffers || !keepsPart(end, oneToOne !== undefined)) {
        discard();
      }
    };
    /** The connection failed before it opened: the direct route had its chance, and the CLI can't add the relay on a connection it has (0186). */
    const neverConnected = () => {
      if (current() && attempt.peer?.answered && !attempt.channelOpen && !attempt.relayRefused) {
        granted = true;
      }
    };
    // The peer dropped, or never connected (ICE failed). If the sender's tab
    // closed, `host-gone` arrives within moments of the drop, before or after
    // it; wait for it so the end says why.
    const lost = () => {
      // A channel lost before 10 s isn't steady, even when the grace for `host-gone` ends after them.
      clearTimeout(steadyTimer);
      // While asking, the dead peer is kept until the sender answers or goes away. While joining
      // again, receiveFile's rejection starts the new attempt.
      if (!current() || keepsDeadPeer(attempt) || attempt.rejoining) {
        return;
      }
      // After the accept a `host-gone` changes nothing: the file continues.
      if (accepted()) {
        finish(LOST);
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
        }, delays.hostGoneGrace),
      );
    };
    const dropped = () => {
      if (attempt.rejoining && current()) {
        // Only now, with the part kept: the new attempt continues it. Only the sender's `turn` is
        // counted in turnRestarts, which also makes the new attempt start with our relay.
        again(rejoinAs);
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
      rejoinAs = "rejoin";
      attempt.rejoining = true;
      abort.abort(new Error("joining again"));
    };
    // A short transfer can end before the path resolves, so this checks the attempt, not current().
    let path: OpenPath | undefined;
    let read = false;
    let shown: OpenPath | undefined;
    /** This attempt was taking the file while its route was our relay or unknown. */
    let detour = false;
    /** The bytes this attempt continues from. */
    let from = 0;
    attempt.mayDetour = () => attempt.receiving && (detour || !read);
    const showRoute = () => {
      relayed ||= attempt.receiving && path === "relay";
      detour ||= attempt.receiving && read && (!path || path === "relay");
      const route = relayed && (attempt.receiving || attempt.resuming) ? "relay" : path;
      if (route !== shown) {
        shown = route;
        const straight = route !== undefined && route !== "relay" && !detour && !detoured;
        emit({ type: "route", path: route, straight });
      }
    };
    const showPath = (resolved: OpenPath | undefined) => {
      if (latest === attempt) {
        path = resolved;
        read = true;
        emit({ type: "path", path });
        showRoute();
      }
    };
    // Without it, a sender whose signals never arrive leaves "Connecting…" up for good.
    let connectTimer: ReturnType<typeof setTimeout> | undefined;
    /** Waits, with no connect timeout, for the sender to allow our relay; false when nobody is asked. */
    const waitForRelay = (): boolean => {
      if (!current() || !waitsForRelay(attempt)) {
        return false;
      }
      attempt.stalled = true;
      if (!attempt.asking) {
        attempt.timers.push(
          setTimeout(
            () => !attempt.channelOpen && emit({ type: "relay-wait-long" }),
            CONTACT_AFTER_MS,
          ),
        );
      }
      attempt.asking = true;
      clearTimeout(connectTimer);
      emit({ type: "relay-wait" });
      return true;
    };
    const armConnectTimeout = () => {
      clearTimeout(connectTimer);
      connectTimer = setTimeout(() => {
        // SETUP_TIMEOUT_MS is over: a sender that isn't asked has refused, or its channel is open.
        if (attempt.peer?.answered && !attempt.peer.connected && waitForRelay()) {
          return;
        }
        if (!attempt.channelOpen) {
          neverConnected();
          // After a drop, a sender the server still lists may never come: another lost connection.
          finish(
            attempt.peer || (carries && (paired || accepted() || rejoins > 0)) ? LOST : SERVER,
          );
        }
      }, delays.connect);
      attempt.timers.push(connectTimer);
    };
    // A parked join waits for its sender with no time limit: the timeout starts at `joined`. With
    // "continue", a group's join after a `turn` waits only that long for the sender it had.
    // "continue" arms only for that case and at `joined`: an unreachable server leaves the run
    // waiting for the caller's own limit, and a socket that never opens isn't a lost connection.
    if (carries ? paired : !attempt.parked) {
      armConnectTimeout();
    }
    const armOfferLimit = () => {
      attempt.stopOffer?.();
      attempt.stopOffer = limit(delays.offer, () => {
        if (!taking()) {
          finish({ type: "failed", reason: "too-slow" });
        }
      });
    };
    // A group's page that paired parks again only for the same sender, such as after `refused` with
    // `turn`. Its card still counts it as paired, so a sender that never comes back can't keep it.
    if (paired) {
      armOfferLimit();
    }

    const ask = () => {
      // Without a certificate to make, a link's key is derived at `joined`.
      if (
        !opened ||
        (options.certificate && ((!signalKey && !request) || !certificate)) ||
        !current()
      ) {
        return;
      }
      if (mark) {
        signaling.send({ t: "gate", link: linkId, mark });
      } else {
        join(undefined);
      }
    };
    let saidJoin = false;
    const join = (token: string | undefined) => {
      joinSent = true;
      joinToken = token;
      if (!attempt.parked && !carries) {
        armConnectTimeout();
      }
      signaling.send(
        token !== undefined
          ? { t: "join", link: linkId, attempt: id, token }
          : attempt.parked
            ? { t: "join", link: linkId, attempt: id, wait: true, ...(group && { group: true }) }
            : { t: "join", link: linkId, attempt: id },
      );
      if (!saidJoin) {
        saidJoin = true;
        emit({ type: "join" });
      }
    };
    if (!request && options.certificate) {
      void deriveSignalKey(attempt.secret, linkId).then(
        (key) => {
          signalKey = key;
          ask();
        },
        () => finish(SERVER),
      );
    }
    // finish() and ask() do nothing once a newer attempt started or this one ended.
    void options.certificate?.().then(
      (made) => {
        certificate = made;
        ask();
      },
      (error: unknown) => finish({ type: "error", problem: certificateProblem(error) }),
    );
    signaling.onOpen(() => {
      // Before the `resume` or `join` below, which the log reads against this socket.
      emit({ type: "socket-open" });
      // With "continue" a socket that dropped after opening ends the attempt or goes on without
      // the server, so the attempt joins on its first open only.
      if (!current() || (carries && opened)) {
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
    /** What a socket that closed after it opened leaves to do. */
    const closeAction = (hasToken: boolean) => {
      const action = onSocketClose({
        channelOpen: attempt.channelOpen,
        aborted: abort.signal.aborted,
        // On a page, the answer rules out a new connection only where that is a guess `again`
        // doesn't count, or one the recipient has to compare (decision 0186).
        answered:
          attempt.peer?.answered === true &&
          (carries || group !== undefined || (!request && attempt.peer.check)),
        hasToken,
        parked: attempt.parked === true,
      });
      // With "continue", a socket that dropped before the channel opened is a lost connection
      // after the accept or a group's pairing, and otherwise waits again, however far it got.
      if (carries && (action === "restart" || action === "repark")) {
        return accepted() || paired ? "lost" : "repark";
      }
      return action;
    };
    /** Goes on without a socket that can take the attempt back, as before decision 0033. */
    const without = (hasToken: boolean) => {
      // Joining again: the rejection starts the new attempt, which opens its own socket.
      if (!endsAttempt(attempt)) {
        return;
      }
      switch (closeAction(hasToken)) {
        case "resume":
          // The signaling client opens a new socket, and onOpen sends `resume` on it.
          waiting = true;
          break;
        case "close":
          // The transfer goes on without the server, which can no longer recover a dropped route.
          waiting = false;
          signalingClosed = true;
          void closeSocket(attempt);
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
          void closeSocket(attempt);
          attempt.timers.push(
            setTimeout(() => {
              if (current()) {
                again("repark");
              }
            }, delays.repark(reparks)),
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
      const hasToken = resumeToken !== undefined;
      const ends = carries && opened && closeAction(hasToken) === "lost" && lostEnd() !== undefined;
      emit({
        type: "socket-closed",
        code,
        retries: !byClient && current() && !attempt.channelOpen && !ends,
      });
      // While joining again the new attempt opens its own socket.
      if (byClient || !current() || attempt.rejoining) {
        return;
      }
      if (!opened) {
        // The client retries; the connect timeout bounds the wait (with "continue", the caller's own limit does).
        return;
      }
      without(hasToken);
    });
    const channelOpened = (channel: RTCDataChannel, info: PeerOpenInfo) => {
      if (!current()) {
        return;
      }
      attempt.channelOpen = true;
      gone = 0;
      armSteady();
      attempt.check = info.check;
      attempt.unconfirmed = info.check;
      if (options.link && numbered && !info.check) {
        finish({ type: "error", problem: "no-number" }, false, true);
        return;
      }
      if (attempt.asking) {
        // ICE connected after the waiting view went up: drop the waiting text.
        emit({ type: "connecting" });
      }
      run(channel, info);
    };
    // The data channel opened: receiveFile runs the transfer, and its end ends the attempt.
    const run = (channel: RTCDataChannel, info: PeerOpenInfo) => {
      const hooks = options.receive(attempt, attempt.senderKey, info.path);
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
      // DECLINE or RECEIPT: the peer lingers until the sender closes the channel, for delays.linger at most.
      const linger = new Promise<void>((resolve) =>
        channel.addEventListener("close", () => resolve()),
      );
      // With "continue", what an attempt that is no longer current received still ends the run.
      const settle = (end: ReceiverEnd, lingers: boolean | Promise<void> = false) =>
        carries && latest !== attempt ? endRun(end) : finish(end, lingers);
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
      let name = "";
      // A group's submission counts only once its sender heard "delivered", or it could arrive twice.
      const arrivedHook = group ? undefined : hooks.arrived;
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
        limit,
        ...(confirmed && {
          confirm: confirmed,
          onChecked: () => {
            attempt.unconfirmed = false;
          },
        }),
        ...(resumable && { resumable }),
        ...(request && { fields: request.fields, group: group !== undefined, from: request.from }),
        ...(oneToOne?.number && { number: true }),
        ...(hooks.check && { check: hooks.check }),
        ...(arrivedHook && {
          onVerified: () => {
            attempt.closing = true;
          },
        }),
        onOffer(offer) {
          attempt.resuming = false;
          attempt.offered = true;
          name = offer.from;
          if (!current()) {
            return new Promise(() => {});
          }
          relayed = false;
          showRoute();
          // A group's submission arrives without a click, up to its cap (decisions 0108 point 2 and 0116).
          if (request && group && !takesOffer(request.fields, offer)) {
            attempt.declinedAs = { type: "failed", reason: "too-big" };
            return Promise.resolve(undefined);
          }
          return hooks.offer(offer).then((sink) => {
            if (sink && !("write" in sink)) {
              attempt.declinedAs = sink;
              return undefined;
            }
            if (!sink) {
              // A question that ended with its connection was never answered.
              if (!signal.aborted) {
                attempt.declinedAs = { type: "declined" };
              }
            } else {
              attempt.receiving = true;
              if (latest === attempt) {
                showRoute();
              }
              // The first take (the page's own under the cap, or Receive) pins this sender (0107, 0114, 0121).
              if (oneToOne && attempt.senderKey !== undefined && !signal.aborted) {
                pinned ??= attempt.senderKey;
                trusted = true;
              }
            }
            return sink;
          });
        },
        onResume(offer, bytes) {
          if (current()) {
            attempt.receiving = true;
            relayed &&= bytes > 0;
            from = bytes;
            showRoute();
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
          attempt.closing = false;
          if (result.type === "check-differs") {
            settle({ type: "error", problem: "differs" });
          } else if (result.type === "declined") {
            settle(attempt.declinedAs ?? { type: "declined" }, linger);
          } else {
            // RECEIPT went out, so its sender heard "delivered": it counts even if the attempt
            // ended meanwhile.
            const answer = answerOf(result.sha256, name);
            if (group && senderKey !== undefined && group.listed.get(senderKey) === answer) {
              hooks.repeated?.();
            } else {
              if (group && senderKey !== undefined) {
                group.listed.set(senderKey, answer);
              }
              hooks.received?.(result);
            }
            settle({ type: "received" }, linger);
          }
        },
        (error: unknown) => {
          attempt.closing = false;
          const arrived = error instanceof ReceiveError ? error.arrived : undefined;
          if (arrived && arrivedHook && current()) {
            arrivedHook(arrived);
            finish({ type: "received" });
            return;
          }
          const part = error instanceof ReceiveError ? error.resumable : undefined;
          // Only a part that didn't grow shows that this attempt carried nothing.
          detoured ||= attempt.mayDetour?.() === true && part?.verifier.bytesReceived !== from;
          delete attempt.mayDetour;
          // With "continue", any part of a file the caller accepted, while the attempt is current.
          // Otherwise not current(): a refusal or the grace timer can end the attempt as failed
          // before this lands. A group's submission is never resumed (decision 0108 point 3), nor a
          // text, which a bundle's manifest shows only after its META (decision 0111 point 1).
          const keeps = carries
            ? accepted() && current()
            : latest === attempt &&
              !group &&
              !attempt.saidDiffers &&
              (!attempt.ended ||
                (attempt.ending !== undefined &&
                  keepsPart(attempt.ending, oneToOne !== undefined)));
          if (part && keeps && (carries || !isText(part.sink))) {
            kept = part;
          } else {
            void part?.sink.abort();
          }
          const reason = error instanceof ReceiveError ? error.reason : "connection";
          if (attempt.declinedAs) {
            // Also when the connection was lost before DECLINE was out.
            settle(attempt.declinedAs);
          } else if (reason === "checksum") {
            // RECEIPT went out for a mismatch: linger so it reaches the sender.
            settle({ type: "failed", reason: "checksum" }, linger);
          } else if (reason === "too-big") {
            // DECLINE went out after the accept: linger as for the RECEIPT above.
            settle({ type: "failed", reason: "too-big" }, linger);
          } else if (reason === "mismatch") {
            // A bundle that doesn't answer the form: nothing is kept, and the link serves the next sender.
            if (current() && oneToOne) {
              unpin();
            }
            settle({ type: "failed", reason: "mismatch" });
          } else if (reason === "save") {
            settle({ type: "error", problem: "save", cause: (error as ReceiveError).cause });
          } else if (reason === "invalid" || reason === "outdated" || reason === "peer-outdated") {
            settle({ type: "failed", reason });
          } else if (carries && keeps && !part) {
            // Nothing to continue: END had arrived, or the last write failed.
            finish(LOST, false, true);
          } else {
            // With the part kept above: a new attempt, when the attempt was joining again, continues it.
            dropped();
          }
        },
      );
    };
    const pair = (joined: JoinedMessage, key: CryptoKey, made: RTCCertificate | undefined) => {
      // The sender allowed the relay since, and its `turn` went to a socket that had died (0186).
      granted ||= restarts && withheld && joined.turn;
      // A peer that can't restart ICE can't add the relay later, so it takes it whenever offered.
      const withRelay = restarts
        ? relayFromStart({
            turn: joined.turn,
            turnRestarts,
            granted: granted || session?.granted() === true,
          })
        : joined.turn;
      // TURN on an attempt a `turn` started can only come from a grant.
      if (withRelay && restarts) {
        granted = true;
        session?.keepGrant();
      }
      attempt.peer = makePeer({
        signaling,
        linkId,
        attempt: id,
        signalKey: key,
        ...(made && { certificate: made }),
        ...(options.rtc && { rtc: options.rtc }),
        iceServers: joined.iceServers,
        relayFromStart: withRelay,
        onSetupStalled: () => {
          attempt.stalled = true;
          waitForRelay();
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
          // A stalled channel isn't steady, though its readyState reads "open" while ICE restarts.
          clearTimeout(steadyTimer);
          if (
            !restarts ||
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
        onConnected: () => {
          restart.connected();
          // The peer calls this only after the open, when ICE reconnects: the 10 s start again.
          if (current()) {
            armSteady();
          }
        },
        onClose: (reason) => {
          emit({ type: "peer-closed" });
          if (reason === "connection-failed" || reason === "connection-closed") {
            neverConnected();
          }
          return reason === "unsupported"
            ? finish({ type: "error", problem: "browser" })
            : reason === "outdated" || reason === "peer-outdated"
              ? finish({ type: "failed", reason })
              : lost();
        },
      });
      emit({ type: "paired" });
    };
    // A request's pairing (decision 0063): from `joined` until its first `relay`, the sender's key.
    let awaitingKey: JoinedMessage | undefined;
    // From that key until the peer exists; the signals after the key wait for it, in order.
    let pairing: Promise<void> | undefined;
    const pairWith = async (own: ReceiverRequest, joined: JoinedMessage, data: string) => {
      const key = parseJobKey(data);
      if (key && current()) {
        emit({ type: "sender", key });
      }
      let derived: { secret: string; signalKey: CryptoKey } | undefined;
      try {
        if (key) {
          const made = await deriveRequestSecret(own.keys, "recipient", linkId, key);
          derived = { secret: made, signalKey: await deriveSignalKey(made, linkId) };
        }
      } catch {
        // Not a point on the curve, or the page's own key.
      }
      if (!current() || (options.certificate && !certificate)) {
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
      if (key !== lastKey) {
        lastKey = key;
        withheld = attempt.relayUp === true;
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
    /**
     * Whether a refused link's `join` is sent again once this run met its sender: on `unknown` it may
     * be back in a moment, and on `busy` the server or the sender may still hold the connection that
     * was lost (decision 0186).
     */
    const seeksAgain = (reason: RefusedReason): boolean => {
      if (!met || accepted()) {
        return false;
      }
      // After `joined`, the sender itself says it dropped the link.
      if (reason === "unknown" && !clicked && !mark && !attempt.peer && !pairing) {
        seek("left", delays.senderBack);
        attempt.parked = true;
        clearTimeout(connectTimer);
        join(undefined);
        return true;
      }
      // While a part is kept, the page says that the link is busy, with Try again.
      if (reason === "busy" && kept === undefined) {
        // With "continue" the caller's own limit ends it.
        if (!carries) {
          seek("busy", delays.connect);
        }
        again("same", delays.busy);
        return true;
      }
      return false;
    };
    /**
     * With "continue": a refusal other than `turn` that ends no transfer under way. A sender
     * signals only a join it took, so after its first signal a link's refusal is a lost
     * connection; a request's ends the run. A link's other refusals end the run (0146), but
     * `busy` after a drop starts a new attempt after a pause, and a request's `busy` after a drop
     * parks the same attempt again: the server or the sender still holds the lost connection.
     */
    const refusedOnward = (reason: Exclude<RefusedReason, "turn">) => {
      const took = accepted();
      const later = (ms: number, run: () => void) =>
        attempt.timers.push(setTimeout(() => current() && run(), ms));
      if (reason === "drop" || (options.link && attempt.heardSender)) {
        finish(LOST);
      } else if (options.link) {
        if (reason === "starting") {
          later(delays.starting, () => join(undefined));
        } else if (reason === "busy" && (took || rejoins > 0)) {
          again("same", delays.busy);
        } else if (!seeksAgain(reason)) {
          finish(took ? LOST : { type: "error", problem: reason }, false, true);
        }
      } else if (attempt.heardSender || paired) {
        finish(LOST, false, true);
      } else if ((took || rejoins > 0) && reason === "busy") {
        attempt.parked = true;
        awaitingKey = undefined;
        clearTimeout(connectTimer);
        later(delays.busy, () => join(undefined));
      } else if (retriesRefusal(attempt, reason)) {
        later(reason === "busy" ? delays.busy : delays.starting, () => join(joinToken));
      } else {
        finish(took ? LOST : SERVER, false, true);
      }
    };
    const handle = (message: ServerMessage) => {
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
            session?.keepToken(undefined);
            if (mark) {
              ask();
            } else {
              finish({ type: "error", problem: "unbound" });
            }
            break;
          }
          // Someone else may host this link ID now, without the code that guards the emailed one.
          if (!message.to) {
            session?.keepToken(undefined);
            finish({ type: "error", problem: "unbound" });
            break;
          }
          const token = session?.token();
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
          session?.keepToken(message.token);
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
          if (action === "ignore" || (options.certificate && !certificate)) {
            break;
          }
          if (action === "rejoin") {
            // The answer to a repeated `join`. The peer ignores one it never asked for.
            attempt.peer?.rejoined(message.iceServers);
            break;
          }
          attempt.relayRefused = !message.turn;
          if (seeking?.problem === "left") {
            stopSeeking();
          }
          // A link's join after the accept waited for its sender (0146).
          if (!request && (attempt.parked || carries)) {
            attempt.parked = false;
            armConnectTimeout();
          }
          if (request) {
            // Paired: the sender's key comes first, and the wait for the channel starts now.
            attempt.parked = false;
            awaitingKey = message;
            armConnectTimeout();
            emit({ type: "connecting" });
          } else if (signalKey) {
            pair(message, signalKey, certificate);
          } else if (!options.certificate) {
            // The relays that arrive meanwhile wait for the peer (relayRoute's "queue").
            const joined = message;
            pairing = deriveSignalKey(attempt.secret, linkId).then(
              (key) => {
                signalKey = key;
                if (current()) {
                  pair(joined, key, undefined);
                }
              },
              () => finish(SERVER),
            );
          }
          break;
        }
        case "turn-up":
          if (current() && message.link === linkId && message.attempt === id) {
            attempt.relayUp = true;
            withheld = true;
          }
          break;
        case "resume": {
          // Without restarts no token is kept, and no `resume` goes out.
          if (!restarts) {
            break;
          }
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
          if (current()) {
            met = true;
            stopSeeking();
          }
          const route = relayRoute({
            awaitingKey: awaitingKey !== undefined,
            pairing: pairing !== undefined,
          });
          if (route === "key" && request && awaitingKey) {
            pairing = pairWith(request, awaitingKey, message.data);
            awaitingKey = undefined;
          } else if (route === "queue") {
            attempt.reading = pairing?.then(() => attempt.peer?.handleRelay(message.data));
          } else {
            attempt.reading = attempt.peer?.handleRelay(message.data);
          }
          break;
        }
        case "refused":
          // Whether the signals before it opened says why the sender gave up.
          if (message.reason === "drop" && attempt.reading && !attempt.peer?.answered) {
            const { reading } = attempt;
            attempt.reading = undefined;
            void reading.then(() => current() && handle(message));
            break;
          }
          // Before the channel opens, the sender allowed our relay: join again to get its
          // credentials. After, the sender can't restart ICE and asks for a new join. Checked
          // first, because the sender has signaled by then.
          if (message.reason === "turn") {
            // Without restarts nothing can join again once the channel is open: the connection is
            // lost. With "continue", after the accept too, so the file continues.
            if (!restarts && (attempt.channelOpen || accepted())) {
              finish(LOST);
              break;
            }
            const next = current()
              ? turnRefused(attempt, turnRestarts, MAX_TURN_RESTARTS)
              : "ignore";
            if (next === "restart") {
              granted = true;
              session?.keepGrant();
              emit({ type: "relay-allowed" });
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
          if (message.reason === "drop") {
            neverConnected();
            if (options.link && attempt.peer?.unread && !keyWorks) {
              finish({ type: "error", problem: "unreadable" });
              break;
            }
          }
          if (attempt.saidDiffers) {
            finish({ type: "error", problem: "differs" });
          } else if (carries) {
            refusedOnward(message.reason);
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
                message.reason === "busy" ? delays.busy : delays.starting,
              ),
            );
          } else if (oneToOne && message.reason === "busy" && kept === undefined) {
            // The sender hasn't noticed yet that the last connection dropped (decision 0131).
            attempt.timers.push(setTimeout(() => current() && again("same"), delays.busy));
          } else if (
            message.reason !== "starting" &&
            !(options.link && seeksAgain(message.reason))
          ) {
            // retriesRefusal always takes `starting`.
            finish(message.reason === "drop" ? LOST : { type: "error", problem: message.reason });
          }
          break;
        case "host-gone":
          // A transfer under way can finish without the server; the peer
          // closing ends it if the sender really went away. Before that,
          // browsers can take many seconds to notice a closed tab over the
          // data channel, so trust the server. A request waits for its sender again, and a link's
          // recipient for delays.senderBack, unless the server emailed the link: it dropped its
          // binding with the sender's socket (decision 0186).
          switch (
            hostGoneAction({
              receiving: taking(),
              aborted: abort.signal.aborted,
              // A group's page ends the attempt, and finish() tells its card it ended.
              waits: group === undefined && !mark && !attempt.saidDiffers,
            })
          ) {
            case "remember":
              attempt.hostGone = true;
              break;
            case "repark":
              if (current()) {
                if (accepted()) {
                  finish(LOST);
                  break;
                }
                // Its DECLINE may still be on its way, and receiveFile's end ends the attempt so.
                if (attempt.declinedAs) {
                  break;
                }
                if (!request) {
                  met = true;
                  seek("left", delays.senderBack);
                }
                if (request || !attempt.channelOpen || attempt.receiveFailed) {
                  // A server or a sender that keeps leaving would otherwise get a loop without a pause.
                  const delay = gone > 0 ? delays.repark(gone - 1) : 0;
                  gone += attempt.channelOpen ? 0 : 1;
                  if (delay > 0) {
                    emit({ type: request ? "waiting" : "connecting" });
                  }
                  again("same", delay);
                } else if (!attempt.rejoining) {
                  // Its rejection keeps the part.
                  rejoinAs = "same";
                  attempt.rejoining = true;
                  abort.abort(new Error("joining again"));
                }
              }
              break;
            case "end":
              // As under "repark".
              if (!attempt.declinedAs) {
                attempt.hostGone = true;
                finish({ type: "error", problem: attempt.saidDiffers ? "differs" : "left" });
              }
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
    };
    signaling.subscribe((message) => {
      // A client that hands each message to every attempt's handler, as the CLI's tests' fake
      // does, would hand an attempt this message that began it.
      if (message === bornDuring) {
        return;
      }
      const outer = handling;
      handling = message;
      try {
        handle(message);
      } finally {
        handling = outer;
      }
    });
  };

  return {
    start: () => {
      giveUp?.();
      giveUp = undefined;
      stopSeeking();
      answers = 0;
      gone = 0;
      begin(0, 0, 0, true);
    },
    get attempt() {
      return latest;
    },
    get keeping() {
      return kept !== undefined;
    },
    get pinned() {
      return pinned !== undefined;
    },
    pin(key, matched) {
      if (oneToOne) {
        pinned ??= key;
        trusted ||= matched && pinned === key;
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
      clearTimeout(pause);
      giveUp?.();
      giveUp = undefined;
      stopSeeking();
      if (attempt && !attempt.ended) {
        release(attempt);
      }
      discard();
      return Promise.all([...lingering.values()].map(({ closed }) => closed)).then(() => {});
    },
    closeNow(persisted) {
      for (const { now } of lingering.values()) {
        now();
      }
      const attempt = latest;
      // An ended one's peer is closed, or was lingering and closed above.
      if (attempt && !attempt.ended) {
        closePeer(attempt);
      }
      if (!persisted && attempt) {
        void closeSocket(attempt);
      }
    },
  };
}
