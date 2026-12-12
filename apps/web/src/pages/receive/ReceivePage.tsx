// The recipient page: open a link, see what is offered, accept it, and save
// the file, or show the text, once its checksum is verified. Each attempt's
// connection (the socket, the gate, the join, resume, refusals, the sender's
// key, the peer and the relay) runs in @fidant/transfer/receiver-controller
// (decision 0147), which hands the open channel to the page; the page runs
// receiveFile on it and shows every step, which ConnectSteps.tsx, FileSteps.tsx
// and EndSteps.tsx draw. The rules below are both halves'; the counts and
// waits are the controller's.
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
//   channel is open (decision 0031). `host-gone` ends it until the file starts
//   arriving. A transfer under way needs the server only to recover a dropped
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
//   kept nowhere else. The path shown follows the peer (onPath). Once the
//   channel is open, the answers a repeated `join` can get instead never end
//   the transfer: `refused` with `busy` (the server's cap, or an older
//   sender's page), any `refused` after `host-gone`, a `gate`, and an older
//   server's `error`. The page shows nothing new; the progress stops until the
//   connection is back, or the peer gives up and the attempt ends as lost.
// - If the signaling socket drops before the data channel opens, a new
//   attempt starts (new socket, new attempt ID), unless this page already
//   answered the sender's offer: the answer gave anyone in the middle this
//   connection's safety number, so every new connection would be another guess, and only
//   the recipient's "Try again" makes one. A `token` counts only as the
//   answer to a code this page sent. A socket that never opened is
//   left to the signaling client's own retries. A server that started less
//   than STARTING_MS ago may not know the sender's link yet, because the
//   sender is still reconnecting, and refuses with `starting`: the page sends
//   the same `join` again on the same socket after 1 s, and each
//   `join` re-arms the connect timeout, so the server decides when waiting
//   ends (decision 0018). `refused: unknown` always ends the attempt.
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
//   "server" (no `joined` yet), so "Connecting…" never stays up for good.
// - The relay is off unless the sender allows it (decision 0036). When the
//   server said a relay is up (`turn-up`) and the peer reports a stall with no
//   open channel, the page stops that timeout, keeps its peer and socket and
//   says it waits for the sender to allow our relay, with no deadline (but on a
//   group's link, see below) and no Try again. `refused` with `turn` means the
//   sender allowed it: before the channel opens, a new attempt starts by
//   itself, and the page remembers the grant in the tab's session storage, so a
//   reload keeps it. An attempt after a grant, Try again's and a reload's
//   included, builds its peer with the relay's TURN servers from the start
//   (relayFromStart), since the CLI can't add the relay later; a sender that allowed the relay up
//   front still gets a STUN-first first attempt (decision 0019). `host-gone`,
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
//   differs discards any part a lost connection kept.
// - When the data channel opens, receiveFile runs the transfer. The offer
//   screen resolves its decision with a Sink (Receive) or undefined (Decline);
//   a one-to-one request's page resolves it itself for an answer under the cap.
//   Every transfer is a bundle (decision 0114). A form of several fields or a
//   group request takes it into memory and reads it once it has arrived;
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
// and not one that ended as "differed" (keepsPart in lib/receive-problem.ts).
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
// page's own or `accept` refuses (the pin) ends the attempt with no answer and no candidates.
//
// Every request answer is a bundle (decision 0114), and its offer lists the form's labels. A
// one-to-one request of one field takes it as a sent bundle: the page's first take (its own under
// the cap below, or Receive), then openBundle, which fails an item that isn't its field's kind
// as "mismatch" before anything is written, and a choice field's text is checked before RECEIPT.
// A form of several fields, and a group request, take it into memory and check it with
// readBundle, and its choices, before RECEIPT.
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
//
// The secret stays in this tab (it is never stripped from the address bar in
// this demo). The file name and size, or the text, are shown, never logged or
// sent anywhere.

import { isLinkId } from "@fidant/protocol";
import {
  type BundleEntry,
  type BundleItem,
  BundleSink,
  isBundle,
  MAX_ITEMS,
  readBundle,
} from "@fidant/transfer/bundle";
import { type Field, singleField } from "@fidant/transfer/form";
import { parseRecipientLocation } from "@fidant/transfer/link";
import {
  type OpenPath,
  type PeerOpenInfo,
  recipientCertificate,
  webRtcAvailable,
} from "@fidant/transfer/peer";
import type { FileOffer, Resumable, Sink } from "@fidant/transfer/receive-file";
import { ReceiveError, receiveFile } from "@fidant/transfer/receive-file";
import { takesOffer } from "@fidant/transfer/receive-guards";
import {
  createReceiverController,
  type ReceiverAttempt,
  type ReceiverController,
  type ReceiverEnd,
} from "@fidant/transfer/receiver-controller";
import type { RecipientStatus } from "@fidant/transfer/sender-state";
import { decodeText, isTextOffer } from "@fidant/transfer/text-secret";
import { Fragment, type VNode } from "preact";
import { useEffect, useId, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { LinkSteps } from "../../components/LinkSteps.tsx";
import { type NotifyMeState, useNotifyMe } from "../../components/NotifyMe.tsx";
import { PageBar } from "../../components/PageBar.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import type { TransferStatus } from "../../lib/favicon.ts";
import { displayName, etaTracker, toHex } from "../../lib/format.ts";
import { notify } from "../../lib/notify.ts";
import {
  answersChoices,
  keepsPart,
  peerLostProblem,
  refusedProblem,
} from "../../lib/receive-problem.ts";
import { defaultSignalingUrl } from "../../lib/signaling-list.ts";
import {
  BlobSink,
  canPickFolder,
  canPickSaveFile,
  createFolderSinks,
  createSink,
  isPickerCancel,
  isPickerLapsed,
} from "../../lib/sink.ts";
import {
  createTraceLog,
  fromMessage,
  type TraceLog as Log,
  recordAt,
  type TraceEvent,
} from "../../lib/trace-log.ts";
import { Page, Problem } from "../../ui.tsx";
import { CheckStep, ConnectingStep, VerifyStep } from "./ConnectSteps.tsx";
import { DeclinedStep, FailedStep, RefusedStep } from "./EndSteps.tsx";
import { DoneStep, OfferStep, ReceivingStep, SaveStep } from "./FileSteps.tsx";
import type { DoneItem, HeadingTag, Offer, View } from "./view.ts";

/**
 * What the page keeps for one of the controller's attempts while receiveFile runs, in a map keyed
 * by the attempt, so the page writes nothing of its own onto the controller's object.
 */
type Own = {
  /** A group request's sender offered a bundle larger than its texts can be, so the offer was declined. */
  mismatch?: boolean;
  /** Set once the offer turned out to be a text, so later problems use text wording. */
  text?: boolean;
  /** Set while a sent bundle's item is unknown, so later problems use neutral wording (decision 0111). */
  bundle?: boolean | undefined;
  /** The final view, set when the attempt ends. */
  ending?: View;
  /** The view a received or declined end shows, set just before the attempt ends so. */
  result?: View;
  /**
   * Opens a sent bundle's item sink once its list of items arrived, on whichever attempt receives
   * it then, a resumed one included. Rejects once this attempt ends (BundleSinkOptions.open).
   */
  openBundle?: (entries: BundleEntry[]) => Promise<Sink[]>;
  /** In the save view: opens the save dialog again. */
  save?: (() => void) | undefined;
  /** Ends the attempt after the take as a failure, which the sender sees as one (decision 0111 point 6). */
  stop?: () => void;
  /** Resolves the offer: a Sink to accept, undefined to decline. */
  decide?: ((sink: Sink | undefined) => void) | undefined;
  /** A one-to-one offer the page takes without a click once `holdFile` lets it (decision 0121). */
  unasked?: boolean;
  /** With the safety number on: resolves the recipient's own verdict. */
  confirm?: ((matches: boolean) => void) | undefined;
};

/**
 * A request this page waits on (decisions 0063 and 0074), from the Request a file page, which
 * owns the request, the pin on its sender's key and the fingerprint field. Without it, the page
 * opens the recipient link in the address bar.
 */
export type ReceiveRequest = {
  linkId: string;
  /** The request's own key pair; its public key is in the request link. */
  keys: CryptoKeyPair;
  /** The form sent to each sender (decision 0107); an offer that doesn't answer it is refused. */
  fields: readonly Field[];
  /** The requester's name, which the form carries, "" without one (decision 0145). */
  from: string;
} & (OneToOneRequest | GroupRequest);

/** A one-to-one request's page owns the pin on its sender's key (decision 0107). */
type OneToOneRequest = {
  /**
   * Called with each pairing's sender key, once it is a valid key other than the page's own.
   * True pairs with it; false refuses it, and the pairing ends unanswered (decision 0107).
   */
  accept(key: string): boolean;
  /** Called with a key once `accept` took it, for the fingerprint check. */
  onSenderKey(key: string): void;
  /** Called with the sender key each time the page takes an offer (its own or Receive); the first is pinned. */
  pin(key: string): void;
  /** Clears the pin, when the recipient asks to wait for a new sender, after a refused one or once the pinned one left. */
  unpin(): void;
  /** FORM asks the sender to show the connection's safety number (decision 0120). */
  number?: boolean;
  /**
   * With `number`: called with the sender key and the connection's safety number once the data
   * channel opens, and with undefined once that connection ends.
   */
  onNumber?(key: string, number: string | undefined): void;
  onSubmission?: undefined;
};

/** A group request (decision 0108) has no pin: each sender's key holds only for its own pairing. */
type GroupRequest = {
  /**
   * Called with the submission once RECEIPT went out, even if the page stopped meanwhile, since
   * its sender heard "delivered".
   */
  onSubmission(submission: Submission): void;
  /** Called once the sender's key holds: the card parks another page for the next sender. */
  onPaired(): void;
  /** Called when the page's pairing ended, its submission taken or not: the card drops the page. */
  onEnded(): void;
  /**
   * Called instead of `onEnded` when the page ended with a problem that endsGroup says every later
   * pairing would meet: the card parks no more pages and keeps this one, showing its problem.
   */
  onFailed(): void;
};

/**
 * A group request's submission: the sender's typed name, unverified, and each item under its
 * field's label, a text decoded, a file in memory with its untrusted name (decision 0116).
 */
export type Submission = {
  from: string;
  items: (
    | { label: string; text: string }
    | { label: string; name: string; size: number; blob: Blob }
  )[];
};

/**
 * A state the dev panel (src/dev) puts the page in. While one is set the page connects to nothing,
 * and each new one replaces the page's state in place, so the change shows as it would live.
 */
export type ReceivePreview = {
  /** Left out, the page shows what a malformed link gets. */
  view?: View;
  emailed?: boolean;
  path?: OpenPath;
};

export function ReceivePage({
  onStatus,
  preview,
  shown,
  request,
  holdFile = false,
}: {
  /** Told "active" while a file or text is offered or arriving, which leaving the tab would lose, and "done" once it has arrived. */
  onStatus(status: TransferStatus): void;
  preview?: ReceivePreview | undefined;
  /** False while another page is showing and this one is kept hidden. */
  shown: boolean;
  /** Wait for this request's sender instead of opening the link in the address bar. */
  request?: ReceiveRequest | undefined;
  /**
   * Holds an answer the page would take unasked and keeps Receive and Show off, and a received
   * item's Download and text hidden, as while a typed key fingerprint doesn't match or the safety
   * number isn't confirmed.
   */
  holdFile?: boolean;
}) {
  const { t } = useI18n();
  // On a request, the Request a file page's title is the page's h1, so each step's heading is an h2 under it.
  // It sits in the request's card (FID-775), so headingClass makes it one of the card's lines.
  const Heading: HeadingTag = request ? "h2" : "h1";
  const group = request?.onSubmission !== undefined;
  // Every request answer is a bundle (decision 0114). A form of several fields, or a group's, is
  // held in memory and checked by readBundle before RECEIPT (decision 0109); a one-to-one request
  // of one field streams after the page's first take (its own under the cap, or Receive), as a sent
  // bundle does (decision 0114 point 4).
  const memory = request !== undefined && (request.fields.length > 1 || group);
  const oneToOne = request?.onSubmission ? undefined : request;
  const link = useMemo(
    () =>
      preview
        ? preview.view && { linkId: "", secret: "", ...(preview.emailed && { mark: "" }) }
        : request
          ? // A request's secret comes from each pairing's sender key.
            { linkId: request.linkId, secret: "" }
          : parseRecipientLocation(location),
    [preview, request],
  );
  const [view, setView] = useState<View>({ s: "connecting" });
  const status: TransferStatus =
    view.s === "offer" || view.s === "receiving" || view.s === "save"
      ? "active"
      : view.s === "done"
        ? "done"
        : "idle";
  useEffect(() => onStatus(status), [onStatus, status]);
  // A request page waits for its sender too, and its link stops working once the tab goes. Once
  // done, it still asks while a file it holds in memory was never downloaded (decision 0121 point 6).
  const downloading =
    !preview &&
    (view.s === "receiving" ||
      view.s === "save" ||
      (request !== undefined &&
        (view.s === "connecting" ||
          view.s === "check" ||
          view.s === "offer" ||
          (view.s === "done" &&
            view.items?.some((item) => item.kind === "file" && item.blob && !item.saved) ===
              true))));
  useEffect(() => {
    if (!downloading) {
      return;
    }
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [downloading]);
  const [picking, setPicking] = useState(false);
  // Only in page memory, and on the page rather than the attempt: Try again keeps it, with a marker line.
  const [traces, addTrace] = useReducer(recordAt, "recipient", createTraceLog);
  const trace = (event: TraceEvent) => addTrace({ event, at: Date.now() });
  const notifyMe = useNotifyMe(useId(), true);
  const [path, setPath] = useState<OpenPath | undefined>(undefined);
  const controllerRef = useRef<ReceiverController | undefined>(undefined);
  const attemptOf = () => controllerRef.current?.attempt;
  // Each attempt's own state, dropped with the attempt.
  const ownRef = useRef(new WeakMap<ReceiverAttempt, Own>());
  const own = (attempt: ReceiverAttempt): Own => {
    let state = ownRef.current.get(attempt);
    if (!state) {
      state = {};
      ownRef.current.set(attempt, state);
    }
    return state;
  };
  const ownOf = () => {
    const attempt = attemptOf();
    return attempt && own(attempt);
  };
  const keptRef = useRef<Resumable | undefined>(undefined);
  // A sent bundle's lone item, once its list arrived, so a resumed attempt shows it instead of the bundle.
  const itemRef = useRef<Offer | undefined>(undefined);
  // A sent bundle of several items, or one taken unasked into memory (`memory`): its sink, and once
  // its list arrived, the list and where the files went.
  const sentRef = useRef<
    { sink: BundleSink; entries?: BundleEntry[]; folder?: true; memory?: true } | undefined
  >(undefined);
  // The latest holdFile, for an offer that arrives between renders.
  const holdRef = useRef(holdFile);
  holdRef.current = holdFile;
  const discardKept = () => {
    const kept = keptRef.current;
    keptRef.current = undefined;
    void kept?.sink.abort();
  };

  // Every attempt starts here. The controller ends the one before.
  const start = () => {
    const controller = controllerRef.current;
    if (!controller || preview) {
      return;
    }
    // Before any socket opens: a browser without WebRTC never joins, so the sender's card stays
    // waiting and no attempt at the safety number is used up.
    if (!webRtcAvailable()) {
      discardKept();
      setPicking(false);
      setPath(undefined);
      setView({ s: "failed", problem: "browser" });
      return;
    }
    controller.start();
  };

  /** The view an attempt's end shows. */
  const viewOf = (end: ReceiverEnd, attempt: ReceiverAttempt): View => {
    switch (end.type) {
      case "received":
      case "declined":
        // The receiving half sets the view, with what arrived, before it ends the attempt so.
        return own(attempt).result ?? { s: "declined" };
      case "stopped":
        return { s: "failed", problem: "stopped" };
      case "failed":
        return end.reason === "outdated"
          ? { s: "refused", problem: "outdated" }
          : end.reason === "peer-outdated"
            ? { s: "refused", problem: "senderOutdated" }
            : { s: "failed", problem: end.reason };
      case "error":
        switch (end.problem) {
          case "lost":
            return { s: "failed", problem: peerLostProblem(attempt) };
          case "differs":
            return { s: "failed", problem: "differed" };
          case "left":
            // A one-to-one request's link is this page's own, so there is no new one to ask the sender for.
            return {
              s: "refused",
              problem: oneToOne ? "senderLeft" : attempt.receiving ? "offlineReceiving" : "offline",
            };
          case "unbound":
            return { s: "refused", problem: "unbound" };
          case "old-server":
            return { s: "refused", problem: "oldServer" };
          case "bad-key":
            return { s: "failed", problem: "badSender" };
          case "unknown":
          case "used":
          case "busy":
            return refusedProblem(end.problem, keptRef.current !== undefined);
          default:
            return { s: "failed", problem: end.problem };
        }
    }
  };

  /** Made once, on the first mount that connects: it keeps the relay grant and a group's pairing through Try again. */
  const makeController = (from: { linkId: string; secret: string; mark?: string }) => {
    const { linkId } = from;
    return createReceiverController({
      ...(request
        ? {
            request: request.onSubmission
              ? { linkId, keys: request.keys, group: request }
              : request,
          }
        : { link: from }),
      signalingUrl: defaultSignalingUrl(),
      onMessage: (...args) => {
        const event = fromMessage(...args);
        if (event) {
          trace(event);
        }
      },
      certificate: recipientCertificate,
      session: {
        granted: () => readGrant(linkId),
        keepGrant: () => storeGrant(linkId),
        token: () => readToken(linkId),
        keepToken: (token) => storeToken(linkId, token),
      },
      keeping: () => keptRef.current !== undefined,
      onEvent(event) {
        switch (event.type) {
          case "waiting":
          case "connecting":
            setPicking(false);
            setPath(undefined);
            setView(
              event.type === "waiting" ? { s: "connecting", waiting: true } : { s: "connecting" },
            );
            break;
          case "verify": {
            const { to, asked } = event;
            setView((v) =>
              v.s === "verify" ? v : { s: "verify", to, asked, sending: false, result: undefined },
            );
            break;
          }
          case "code": {
            const { result } = event;
            setView((v) => (v.s === "verify" ? { ...v, sending: false, result } : v));
            break;
          }
          case "relay-wait":
            setView({ s: "connecting", asking: true });
            break;
          case "path":
            setPath(event.path);
            trace({ t: "path", path: event.path, link: linkId });
            break;
          case "relay-added":
            trace({ t: "relay-added", link: linkId });
            break;
          case "socket-open":
            trace({ t: "socket-open" });
            break;
          case "socket-closed":
            trace({ t: "socket-closed", code: event.code });
            break;
          case "peer-closed":
            trace({ t: "peer-closed", link: linkId });
            break;
        }
      },
      onOpen,
      onEnd(end, attempt) {
        const next = viewOf(end, attempt);
        const state = own(attempt);
        state.ending = next;
        if (!keepsPart({ ended: attempt.ended, saidDiffers: attempt.saidDiffers, ...state })) {
          discardKept();
        }
        setView(
          next.s === "refused" || next.s === "failed"
            ? {
                ...next,
                ...(state.text && { text: true }),
                ...(state.bundle && { bundle: true }),
              }
            : next,
        );
      },
    });
  };

  // The data channel opened: receiveFile runs the transfer, and its end ends the attempt.
  const onOpen = (channel: RTCDataChannel, info: PeerOpenInfo, attempt: ReceiverAttempt) => {
    const current = () => attempt.current();
    const state = own(attempt);
    // receiveFile owns the kept part from here, so this attempt's own ending can't abort it while in use.
    const resumable = keptRef.current;
    keptRef.current = undefined;
    if (resumable) {
      attempt.resuming = true;
    }
    state.stop = () => attempt.end({ type: "stopped" });
    // A Safety-number request's page compares this connection's number (decision 0120).
    const senderKey = attempt.senderKey;
    if (oneToOne?.number && oneToOne.onNumber && senderKey !== undefined) {
      const { onNumber } = oneToOne;
      const { signal } = attempt;
      void info.checkNumber.then(
        (number) => !signal.aborted && onNumber(senderKey, number),
        () => {},
      );
      signal.addEventListener("abort", () => onNumber(senderKey, undefined), { once: true });
    }
    let offered: Offer | undefined;
    let items: BundleItem[] | undefined;
    let submitted: Submission["items"] | undefined;
    let timeLeft: ReturnType<typeof etaTracker> | undefined;
    // A sent bundle's bytes count its header too; the item's progress leaves that out.
    let bundleSize = 0;
    let shift = 0;
    const offerOf = (received: FileOffer): Offer => {
      offered = {
        ...received,
        from: displayName(received.from),
        text: isTextOffer(received),
        // A bundle held in memory answers its form and is read once it has arrived (decision 0109).
        ...(!memory && isBundle(received) && { bundle: true }),
      };
      state.text = offered.text;
      state.bundle = offered.bundle;
      if (offered.bundle) {
        bundleSize = offered.size;
        const item = itemRef.current;
        if (item) {
          shift = bundleSize - item.size;
        }
      }
      return offered;
    };
    // Decision 0111 point 1: a secret to memory; a file to the save dialog, opened at once inside
    // what is left of Receive's activation, or from Save once it lapsed or was closed; a file
    // without one to memory. Rejects when the attempt ends, which ends receiveFile's wait.
    // Several items (FID-774): a secret to memory; one file to the save dialog; two or more to a
    // folder the recipient picks, or to memory where the browser has no folder picker.
    state.openBundle = (entries) =>
      new Promise((resolve, reject) => {
        const { signal } = attempt;
        const one = entries.length === 1;
        const files = entries.filter((entry) => !isTextOffer(entry));
        const entry = entries[0] as BundleEntry;
        // A one-field request's item must be its field's kind, a text for a text or choice field,
        // checked before anything is written (decision 0114 point 4).
        const field = request && singleField(request.fields);
        if (field && (field.kind !== "file") !== isTextOffer(entry)) {
          reject(new ReceiveError("mismatch", "the reply doesn't match what was asked for"));
          return;
        }
        const item = one ? offerOf({ ...entry, from: offered?.from ?? "" }) : (offered as Offer);
        if (one) {
          itemRef.current = item;
          shift = bundleSize - entry.size;
        }
        // An answer taken unasked never opens a picker, and lists its items (decision 0121).
        const unasked = sentRef.current?.memory === true;
        const folder = files.length > 1 && !unasked && canPickFolder();
        if ((!one || unasked) && sentRef.current) {
          sentRef.current.entries = entries;
          if (folder) {
            sentRef.current.folder = true;
          }
        }
        const end = () => {
          state.save = undefined;
          reject(signal.reason);
        };
        if (signal.aborted) {
          end();
          return;
        }
        signal.addEventListener("abort", end, { once: true });
        // `picked` holds the files' sinks in order; every text, and every file without one, goes to memory.
        const settle = (picked: Sink[]) => {
          signal.removeEventListener("abort", end);
          state.save = undefined;
          startReceiving(item, 0);
          let next = 0;
          resolve(entries.map((e) => (!isTextOffer(e) && picked[next++]) || new BlobSink()));
        };
        const file = files[0];
        if (!file || unasked || (files.length === 1 ? !canPickSaveFile() : !folder)) {
          settle([]);
          return;
        }
        const pick = () => {
          state.save = undefined;
          // First thing: the save dialog or folder picker needs the click's activation.
          const pending = folder
            ? createFolderSinks(files.map((f) => f.name))
            : createSink(file.name).then((sink) => [sink]);
          setPicking(true);
          pending.then(
            (sinks) => {
              setPicking(false);
              if (signal.aborted) {
                for (const sink of sinks) {
                  void sink.abort();
                }
              } else {
                settle(sinks);
              }
            },
            (error: unknown) => {
              setPicking(false);
              if (signal.aborted) {
                return;
              }
              if (isPickerLapsed(error) || isPickerCancel(error)) {
                state.save = pick;
                setView({
                  s: "save",
                  offer: item,
                  ...(folder ? { folder: true } : !one && { file: file.name }),
                });
              } else {
                signal.removeEventListener("abort", end);
                reject(error);
              }
            },
          );
        };
        pick();
      });
    const startReceiving = (offer: Offer, bytes: number) => {
      attempt.receiving = true;
      timeLeft = etaTracker(offer.size);
      setView({ s: "receiving", offer, bytes });
    };
    const confirm = info.check
      ? new Promise<boolean>((resolve) => {
          state.confirm = resolve;
        })
      : undefined;
    if (confirm) {
      setView({ s: "check", number: undefined });
      void info.checkNumber.then((number) => {
        if (current()) {
          setView((v) => (v.s === "check" ? { ...v, number } : v));
        }
      });
    }
    // A message that arrives while readyState reads "connecting" means the channel can send
    // nothing (decision 0141): the controller joins again, or ends the attempt.
    channel.addEventListener(
      "message",
      () => {
        if (channel.readyState === "connecting") {
          attempt.stuck();
        }
      },
      { signal: attempt.signal },
    );
    receiveFile({
      channel,
      maxMessageSize: info.maxMessageSize,
      secret: attempt.secret,
      attempt: attempt.id,
      signal: attempt.signal,
      ...(confirm && { confirm }),
      ...(resumable && { resumable }),
      ...(request && { fields: request.fields, group, from: request.from }),
      ...(oneToOne?.number && { number: true }),
      // Checked before RECEIPT, so a sender never hears "delivered" for a bundle the page refuses,
      // for a group's submission the page couldn't list, or for a pick its choice field doesn't offer.
      ...(request &&
        (memory || request.fields.some((f) => f.kind === "choice")) && {
          check: async (blob: Blob) => {
            // A streamed one-field answer's `blob` is its lone item, a choice's text in memory.
            if (memory) {
              items = await readBundle(blob, request.fields);
              if (!items) {
                return false;
              }
            }
            if (!(await answersChoices(request.fields, items?.map((i) => i.blob) ?? [blob]))) {
              return false;
            }
            if (group && items) {
              submitted = await Promise.all(
                items.map(async ({ label, kind, name, size, blob: item }) =>
                  kind === "file"
                    ? { label, name, size, blob: item }
                    : { label, text: await decodeText(item) },
                ),
              );
            }
            return true;
          },
        }),
      onOffer(received) {
        attempt.resuming = false;
        attempt.offered = true;
        itemRef.current = undefined;
        sentRef.current = undefined;
        return new Promise((resolve) => {
          if (!current()) {
            return;
          }
          // A group's submission arrives without a click (decisions 0108 point 2 and 0116).
          if (request && group) {
            if (!takesOffer(request.fields, received)) {
              state.mismatch = true;
              resolve(undefined);
              return;
            }
            startReceiving(offerOf(received), 0);
            resolve(new BlobSink());
            return;
          }
          const offer = offerOf(received);
          state.decide = (sink) => {
            state.decide = undefined;
            if (sink) {
              // The page's first take (its own under the cap, or Receive) pins this sender (0107, 0114, 0121).
              if (attempt.senderKey !== undefined) {
                oneToOne?.pin(attempt.senderKey);
              }
              startReceiving(offer, 0);
            }
            resolve(sink);
          };
          // A one-to-one answer under the cap is taken without a click, once neither a typed
          // fingerprint nor an unconfirmed safety number holds it (decisions 0120 and 0121).
          if (oneToOne && takesOffer(oneToOne.fields, received)) {
            state.unasked = true;
            if (!holdRef.current) {
              take(attempt, offer.size, true);
              return;
            }
          }
          setView({ s: "offer", offer });
        });
      },
      onResume(received, bytes) {
        if (current()) {
          const offer = offerOf(received);
          const item = offer.bundle && itemRef.current;
          if (item) {
            offered = item;
            state.bundle = undefined;
          }
          startReceiving(item || offer, Math.max(0, bytes - shift));
        }
      },
      onProgress(bytes) {
        if (!current()) {
          return;
        }
        const shown = Math.max(0, bytes - shift);
        const left = timeLeft?.(performance.now(), shown);
        setView((v) => (v.s === "receiving" ? { ...v, bytes: shown, left } : v));
      },
    }).then(
      (result) => {
        if (result.type === "check-differs") {
          attempt.end({ type: "error", problem: "differs" });
        } else if (state.mismatch) {
          attempt.end({ type: "failed", reason: "mismatch" });
        } else if (result.type === "declined") {
          state.result = { s: "declined", ...(offered?.bundle && { bundle: true }) };
          attempt.end({ type: "declined" }, true);
        } else if (result.type === "received" && offered && submitted && request?.onSubmission) {
          // RECEIPT went out, so its sender heard "delivered": it counts even if the page
          // stopped or the peer dropped meanwhile.
          request.onSubmission({ from: offered.from, items: submitted });
          state.result = { s: "done", offer: offered, blob: undefined, sha256: "" };
          attempt.end({ type: "received" }, true);
        } else if (result.type === "received" && offered) {
          const sha256 = toHex(result.sha256);
          const sent = offered.bundle || sentRef.current?.memory ? sentRef.current : undefined;
          const listed: DoneItem[] | undefined = sent?.entries
            ? sent.entries.map((entry, i) => {
                const blob = sent.sink.blobs[i];
                const { name, type, size } = entry;
                const kind = isTextOffer(entry) ? "text" : "file";
                return { label: "", kind, name, type, size, ...(blob && { blob }) };
              })
            : items;
          state.result = {
            s: "done",
            offer: offered,
            blob: result.blob,
            sha256,
            ...(listed && { items: listed }),
            ...(sent?.folder && { folder: true }),
          };
          attempt.end({ type: "received" }, true);
        }
      },
      (error: unknown) => {
        const kept = error instanceof ReceiveError ? error.resumable : undefined;
        // Not current(): a refusal or the grace timer can end the attempt as failed before this lands.
        // A group's submission is never resumed (decision 0108 point 3).
        if (
          kept &&
          controllerRef.current?.attempt === attempt &&
          keepsPart({ ended: attempt.ended, saidDiffers: attempt.saidDiffers, ...state }) &&
          !group
        ) {
          keptRef.current = kept;
        } else {
          void kept?.sink.abort();
        }
        const reason = error instanceof ReceiveError ? error.reason : "connection";
        // RECEIPT went out for a mismatch: linger so it reaches the sender.
        if (reason === "checksum") {
          attempt.end({ type: "failed", reason: "checksum" }, true);
        } else if (reason === "mismatch") {
          // A bundle that doesn't answer the form: nothing is kept, and the link serves the next sender.
          if (current()) {
            oneToOne?.unpin();
          }
          attempt.end({ type: "failed", reason: "mismatch" });
        } else if (reason === "invalid" || reason === "save") {
          attempt.end({ type: "failed", reason });
        } else if (reason === "outdated" || reason === "peer-outdated") {
          attempt.end({ type: "failed", reason });
        } else {
          // With the part kept above: a new attempt, when the attempt was joining again, continues it.
          attempt.dropped();
        }
      },
    );
  };

  // Runs on mount, and again when a dev preview starts or ends. The cleanup
  // closes the connection when a preview starts. Production never passes a
  // preview. "Try again" calls start() again.
  useEffect(() => {
    if (preview) {
      return;
    }
    // A request's address holds no link: the page that made it shows it.
    if (link && !request) {
      trace({ t: "address-bar" });
      trace({ t: "page-loaded", link: link.linkId });
    }
    if (link) {
      controllerRef.current ??= makeController(link);
    }
    start();
    // Once the page is really going, close the peer so the sender hears it now, not when ICE
    // consent runs out about 15 s later. Unless the page may come back from the back-forward
    // cache, also close signaling with 1000, so the server frees the attempt at once instead of
    // holding it for a takeover (0033).
    const onPageHide = (event: PageTransitionEvent) =>
      controllerRef.current?.closeNow(event.persisted);
    addEventListener("pagehide", onPageHide);
    return () => {
      removeEventListener("pagehide", onPageHide);
      // An ended attempt's timers check the controller's latest attempt, so they do nothing once it is closed.
      controllerRef.current?.close();
      discardKept();
    };
  }, [preview === undefined]);

  useEffect(() => {
    if (!preview) {
      return;
    }
    setView(preview.view ?? { s: "connecting" });
    setPicking(false);
    setPath(preview.path);
  }, [preview]);

  // Each step replaces the button that had focus, so focus moves to the new step's heading.
  const firstView = useRef(true);
  const root = useRef<HTMLDivElement>(null);
  // The next view comes from a button the user pressed here, so it takes focus wherever focus is,
  // such as the request card's fingerprint field outside `root`.
  const userStep = useRef(false);
  useEffect(() => {
    // A group's views change by themselves, so focus stays where its user left it.
    if (firstView.current || group) {
      firstView.current = false;
      return;
    }
    focusHeading(root.current, Heading, userStep.current);
    userStep.current = false;
  }, [view.s]);
  // Only fixed text: the system keeps a notification outside the page. notify() shows nothing
  // while the page has focus or without the recipient's permission.
  useEffect(() => {
    if (preview) {
      return;
    }
    const words = t.receive.notify;
    if (view.s === "done") {
      trace({ t: "received", secret: view.offer.text });
      notify((view.offer.text ? t.secret : t.receive).doneTitle, words.doneBody(view.offer.text));
    } else if (view.s === "offer") {
      notify(words.offerTitle, words.sentBody);
    } else if (view.s === "save") {
      notify(words.saveTitle, words.saveBody);
    } else if (view.s === "failed" || view.s === "refused") {
      notify(words.stoppedTitle, words.stoppedBody);
    }
  }, [view.s]);
  // The safety number needs the recipient once it shows, before they said what the sender read.
  const checkReady = view.s === "check" && view.number !== undefined && view.said === undefined;
  useEffect(() => {
    if (checkReady && !preview) {
      notify(t.receive.notify.checkTitle, t.receive.notify.checkBody);
    }
  }, [checkReady]);
  // Try again and Show again: the user starts a new attempt, which the log marks.
  const startAgain = () => {
    trace({ t: "new-transfer" });
    userStep.current = true;
    start();
  };

  const onDecline = () => {
    const decide = ownOf()?.decide;
    if (decide) {
      userStep.current = true;
      decide(undefined);
    }
  };

  /**
   * Accepts the offer. A form held in memory takes it into a BlobSink; otherwise a sent bundle's
   * list of items decides where the item goes (decision 0111 point 1), always memory when the page
   * takes it `unasked` (decision 0121).
   */
  const take = (attempt: ReceiverAttempt, size: number, unasked?: true) => {
    const state = own(attempt);
    if (!state.decide || attempt.ended || attempt.signal.aborted) {
      return;
    }
    if (memory) {
      state.decide(new BlobSink());
      return;
    }
    const sink = new BundleSink({
      size,
      // A one-field request's answer holds one item (decision 0114 point 4); a send up to MAX_ITEMS.
      maxItems: request ? 1 : MAX_ITEMS,
      // A resumed attempt opens the item sinks of a bundle an earlier one accepted.
      open: (entries) =>
        ownOf()?.openBundle?.(entries) ?? Promise.reject(new Error("attempt ended")),
    });
    sentRef.current = { sink, ...(unasked && { memory: unasked }) };
    state.decide(sink);
  };

  const onReceive = () => {
    const attempt = attemptOf();
    if (view.s !== "offer" || !attempt || !own(attempt).decide || holdFile) {
      return;
    }
    userStep.current = true;
    take(attempt, view.offer.size, own(attempt).unasked ? true : undefined);
  };

  // A held one-to-one answer under the cap is taken once holdFile lets it go (decision 0121).
  useEffect(() => {
    const attempt = attemptOf();
    if (!holdFile && view.s === "offer" && attempt && own(attempt).unasked) {
      take(attempt, view.offer.size, true);
    }
  }, [holdFile, view]);

  const onSave = () => {
    if (view.s === "save") {
      ownOf()?.save?.();
    }
  };

  const onStop = () => ownOf()?.stop?.();

  const onCheck = (matches: boolean) => {
    const attempt = attemptOf();
    const confirm = attempt && own(attempt).confirm;
    if (view.s !== "check" || !attempt || !confirm || attempt.ended) {
      return;
    }
    attempt.saidDiffers = !matches;
    if (!matches) {
      discardKept();
    }
    confirm(matches);
    own(attempt).confirm = undefined;
    setView({ ...view, said: matches });
    focusHeading(root.current, Heading, true);
  };

  const onSendCode = () => {
    if (view.s !== "verify" || view.sending || !attemptOf() || !link?.mark) {
      return;
    }
    setView({ ...view, asked: true, sending: true, result: undefined });
    controllerRef.current?.sendCode();
  };

  const onCode = (event: Event) => {
    event.preventDefault();
    if (view.s !== "verify" || !attemptOf() || !link?.mark) {
      return;
    }
    const input = (event.currentTarget as HTMLFormElement).elements.namedItem(
      "code",
    ) as HTMLInputElement;
    const code = input.value.replace(/\s/g, "");
    // The server drops the connection on a malformed code, so only six digits go out.
    if (!/^[0-9]{6}$/.test(code)) {
      setView({ ...view, result: "wrong" });
      input.focus();
      return;
    }
    setView({ ...view, result: undefined });
    controllerRef.current?.code(code);
  };

  if (!link) {
    return (
      <Page tall>
        <Problem {...t.receive.problems.badLink} />
      </Page>
    );
  }

  const emailed = link?.mark !== undefined;

  const onWaitAgain = () => {
    // A new sender never continues another sender's file.
    oneToOne?.unpin();
    discardKept();
    startAgain();
  };

  // What the four steps around the file share.
  const file = { heading: Heading, fields: request?.fields, memory, emailed, path };
  let body: VNode;
  switch (view.s) {
    case "connecting":
      body = <ConnectingStep view={view} heading={Heading} fields={request?.fields} />;
      break;
    case "verify":
      body = <VerifyStep view={view} heading={Heading} onSendCode={onSendCode} onCode={onCode} />;
      break;
    case "check":
      body = <CheckStep view={view} heading={Heading} onCheck={onCheck} />;
      break;
    case "refused":
      body = <RefusedStep view={view} heading={Heading} onWaitAgain={onWaitAgain} />;
      break;
    case "offer":
      body = (
        <OfferStep
          {...file}
          view={view}
          holdFile={holdFile}
          picking={picking}
          onReceive={onReceive}
          onDecline={onDecline}
        />
      );
      break;
    case "save":
      body = <SaveStep {...file} view={view} picking={picking} onSave={onSave} onStop={onStop} />;
      break;
    case "receiving":
      body = <ReceivingStep {...file} view={view} />;
      break;
    case "done":
      body = <DoneStep {...file} view={view} holdFile={holdFile} setView={setView} />;
      break;
    case "declined":
      body = <DeclinedStep view={view} heading={Heading} onShowAgain={startAgain} />;
      break;
    case "failed":
      body = (
        <FailedStep
          view={view}
          heading={Heading}
          onTryAgain={startAgain}
          onWaitAgain={onWaitAgain}
        />
      );
      break;
  }
  // On a request's card, the send card's step bar (FID-775): where this request is on its way to done.
  const linkStatus: RecipientStatus =
    view.s === "connecting"
      ? view.waiting
        ? "waiting"
        : "connecting"
      : view.s === "verify" || view.s === "check"
        ? "connecting"
        : view.s === "offer"
          ? "offered"
          : view.s === "receiving"
            ? "receiving"
            : view.s === "done"
              ? "delivered"
              : view.s === "declined"
                ? "declined"
                : "failed";
  const content = (
    <>
      {request && (
        <LinkSteps
          status={linkStatus}
          check={false}
          sent={view.s === "receiving" && view.offer.size > 0 ? view.bytes / view.offer.size : 0}
          stopped={view.s === "declined" ? "opened" : undefined}
        />
      )}
      {/* A new key per step makes its heading a new node, so moving focus there is announced. */}
      <div ref={root} class="contents">
        <Fragment key={view.s}>{body}</Fragment>
      </div>
      {/* Always there on a one-person card, so a screen reader hears a reply come while focus is
          elsewhere on the page. A group card's count line says it there. */}
      {oneToOne && (
        <p class="sr-only" role="status">
          {"offer" in view &&
            t.request.reply[view.s === "save" ? "offer" : view.s](
              view.offer.from || t.common.sender,
            )}
        </p>
      )}
      <ReceiveBar view={view} traces={traces} visible={shown} notifyMe={notifyMe} />
    </>
  );
  // The request's own page holds this one in its column.
  return request ? content : <Page tall>{content}</Page>;
}

/**
 * The page's bottom bar, like the send page's: what is happening now, Notify me while the
 * recipient waits, and the Traces button. Green once the file or secret has arrived.
 */
function ReceiveBar({
  view,
  traces,
  visible,
  notifyMe,
}: {
  view: View;
  traces: Log;
  visible: boolean;
  notifyMe: NotifyMeState;
}) {
  const { t } = useI18n();
  const { bar } = t.receive;
  const secret = "offer" in view ? view.offer.text : "text" in view ? view.text === true : false;
  const words = secret ? t.secret : t.receive;
  const done = view.s === "done";
  // While the recipient waits for the sender or for the file, Notify me is worth offering.
  const waiting =
    view.s === "connecting" || view.s === "receiving" || (view.s === "check" && view.said === true);
  const [main, sub] = ((): [string, string | undefined] => {
    switch (view.s) {
      case "connecting":
        return [view.waiting ? bar.waiting : bar.connecting, t.send.keepOpen];
      case "verify":
        return [bar.verify, t.send.keepOpen];
      case "check":
        return [view.said ? bar.checkWaiting : bar.check, t.send.keepOpen];
      case "offer":
        return [bar.offer, undefined];
      case "save":
        return [bar.save, t.send.keepOpen];
      case "receiving":
        return [words.receivingTitle, t.send.keepOpen];
      case "done":
        return [words.doneTitle, bar.checked];
      case "declined":
        return [view.bundle ? t.receive.sent.declinedTitle : t.receive.declinedTitle, undefined];
      case "refused":
      case "failed":
        return [bar.stopped, undefined];
    }
  })();
  const progress =
    view.s === "done"
      ? 1
      : view.s === "receiving"
        ? view.offer.size === 0
          ? 0
          : view.bytes / view.offer.size
        : 0;
  return (
    <PageBar
      main={main}
      sub={sub}
      done={done}
      waiting={waiting}
      progress={progress}
      traces={traces}
      // Its size and type are on the page already.
      facts={[]}
      visible={visible}
      notifyMe={notifyMe}
    />
  );
}

/** Moves focus to the step's heading, an h1 or on a request an h2, under `root` so a screen reader announces it. */
function focusHeading(root: HTMLElement | null, level: HeadingTag, userStep = false): void {
  const heading = root?.querySelector<HTMLElement>(level);
  if (!heading) {
    return;
  }
  // A step that came by itself leaves focus elsewhere on the page where it is: the request page
  // mounts several of these, one per card. Body means the old step's focused control unmounted.
  const active = document.activeElement;
  if (!userStep && active && active !== document.body && !root?.contains(active)) {
    return;
  }
  heading.tabIndex = -1;
  heading.focus();
}

/** Whether the sender granted our relay for this link earlier in this tab. Storage that is blocked acts as empty. */
function readGrant(linkId: string): boolean {
  try {
    return sessionStorage.getItem(`grant:${linkId}`) === "1";
  } catch {
    return false;
  }
}

function storeGrant(linkId: string): void {
  try {
    sessionStorage.setItem(`grant:${linkId}`, "1");
  } catch {
    // Blocked storage keeps the grant only until a reload, as before FID-719.
  }
}

/** This tab's token for an emailed link. Storage that is blocked acts as empty. */
function readToken(linkId: string): string | undefined {
  try {
    const token = sessionStorage.getItem(`token:${linkId}`);
    return isLinkId(token) ? token : undefined;
  } catch {
    return undefined;
  }
}

function storeToken(linkId: string, token: string | undefined): void {
  try {
    if (token === undefined) {
      sessionStorage.removeItem(`token:${linkId}`);
    } else {
      sessionStorage.setItem(`token:${linkId}`, token);
    }
  } catch {
    // Not kept: this attempt still joins, and a reload asks for a new code.
  }
}
