// The recipient page: open a link, see what is offered, accept it, and save
// the file, or show the text, once its checksum is verified.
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
//   the same `join` again on the same socket after STARTING_RETRY_MS, and each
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
// - If the data channel hasn't opened CONNECT_TIMEOUT_MS (30 s) after the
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
//   past that count, the attempt ends as a lost connection instead (decision 0139).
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
// until `joined`; `busy` while parked joins again after BUSY_RETRY_MS, and a socket that drops
// while parked, after a growing jittered wait (`retryDelay`), or `host-gone` before the file
// arrives parks again, never counting as a rejoin. A one-to-one request whose connection ends
// before the offer parks again too, and after BUSY_RETRY_MS when the sender itself says `busy`
// (decision 0131). Each connection that ends so counts as a rejoin, not each `busy`, and a channel
// open for STEADY_MS starts that count over, so a sender that fails the same way each time ends on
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
// ending parks it again after BUSY_RETRY_MS. Its view changes never move focus. After a delivered
// submission the attempt keeps its socket until `host-gone`, or for LINGER_MS, so the server
// doesn't pair the card's parked join with a sender that is leaving (decision 0124).
// Each key gives its sender GROUP_OFFER_MS to make its offer, the wait for our relay included, and
// so does each new attempt of a paired page to bring the next key; otherwise the attempt ends. After
// the offer, receiveFile cuts a sender that stalls, and the attempt ends as declined and keeps its
// socket as after a delivery (decision 0125).
//
// The secret stays in this tab (it is never stripped from the address bar in
// this demo). The file name and size, or the text, are shown, never logged or
// sent anywhere.

import { type CodeResult, isLinkId, type JoinedMessage } from "@fidant/protocol";
import { encodeBase64url } from "@fidant/transfer/base64url";
import {
  type BundleEntry,
  type BundleItem,
  BundleSink,
  isBundle,
  MAX_ITEMS,
  readBundle,
} from "@fidant/transfer/bundle";
import { type Field, singleField } from "@fidant/transfer/form";
import { deriveSignalKey } from "@fidant/transfer/keys";
import { LINK_ID_BYTES, parseRecipientLocation } from "@fidant/transfer/link";
import {
  createRecipientPeer,
  type OpenPath,
  type Peer,
  type PeerOpenInfo,
  recipientCertificate,
  webRtcAvailable,
} from "@fidant/transfer/peer";
import type { FileOffer, Resumable, Sink } from "@fidant/transfer/receive-file";
import { GROUP_OFFER_MS, ReceiveError, receiveFile } from "@fidant/transfer/receive-file";
import {
  createRestartWatch,
  endsAttempt,
  errorProblem,
  hostGoneAction,
  joinedAction,
  joinsAgain,
  onSocketClose,
  onSocketOpen,
  relayRoute,
  resumeAction,
  retriesRefusal,
  takesGate,
  takesRefusal,
} from "@fidant/transfer/receive-guards";
import { deriveRequestSecret, parseJobKey } from "@fidant/transfer/request";
import type { RecipientStatus } from "@fidant/transfer/sender-state";
import {
  connectSignaling,
  retryDelay,
  type SignalingClient,
} from "@fidant/transfer/signaling-client";
import { decodeText, isTextOffer } from "@fidant/transfer/text-secret";
import { cn } from "cn";
import { type ComponentChildren, Fragment, type VNode } from "preact";
import { useEffect, useId, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { Button, buttonVariants } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { LinkSteps } from "../components/LinkSteps.tsx";
import { useI18n } from "../i18n/I18n.tsx";
import type { Messages } from "../i18n/site-en.ts";
import type { TransferStatus } from "../lib/favicon.ts";
import {
  displayName,
  etaTracker,
  formatBytes,
  formatProgress,
  formatTimeLeft,
  toHex,
} from "../lib/format.ts";
import { askToNotify, notify, notifyPermission } from "../lib/notify.ts";
import {
  answersChoices,
  certificateProblem,
  endsGroup,
  keepsDeadPeer,
  keepsPart,
  peerLostProblem,
  refusedProblem,
  relayFromStart,
  takesOffer,
  turnRefused,
  waitsForRelay,
} from "../lib/receive-problem.ts";
import { defaultSignalingUrl } from "../lib/signaling-list.ts";
import {
  BLOB_WARN_BYTES,
  BlobSink,
  canPickFolder,
  canPickSaveFile,
  createFolderSinks,
  createSink,
  isPickerCancel,
  isPickerLapsed,
} from "../lib/sink.ts";
import {
  createTraceLog,
  fromMessage,
  type TraceLog as Log,
  recordAt,
  type TraceEvent,
} from "../lib/trace-log.ts";
import {
  CheckNumber,
  Direct,
  type DirectState,
  field,
  formRows,
  Icon,
  lede,
  Page,
  PathLine,
  Problem,
  SwapLabel,
  TraceDrawer,
  useCopyNote,
} from "../ui.tsx";

const caption = "text-[0.9rem] text-muted-foreground";
/** The emerald the bottom bar turns once the file has arrived, at 4.5:1 or more on the page in both themes. */
const doneColor = "text-emerald-700 dark:text-emerald-400";
/** The sender's name above the heading, styled as the send page's step label. */
const fromLabel = "m-0 mb-1 text-[0.85rem] font-medium text-muted-foreground wrap-anywhere";
/** The box the file sits in, as on the send page. */
const fileBox = "my-6 rounded-2xl border-2 border-border bg-card p-4";
/**
 * The part of the file's box that changes from step to step: the buttons, the progress, the check.
 * Tall enough for each of them, so the box keeps its height and nothing below it moves.
 */
const stage = "flex min-h-24 flex-col justify-center sm:min-h-20";

/**
 * The offered file, the same box on every step from the offer to done, as the send page keeps its
 * file box: its name and type on top, and under them whatever belongs to it right now.
 */
function FileBox({
  offer,
  head,
  bare = false,
  children,
}: {
  offer: Offer;
  /** In a request's card, which is the box already. */
  bare?: boolean;
  /** In place of the file's name and type: a bundle's labels, or nothing once its items show. */
  head?: ComponentChildren;
  children: ComponentChildren;
}) {
  const { t, lang } = useI18n();
  return (
    <div class={`${bare ? "mt-3" : fileBox} flex flex-col gap-4`}>
      {head !== undefined
        ? head
        : !offer.text && (
            <div class="flex min-w-0 items-center gap-3">
              <Icon name="file" class="size-8 flex-none text-muted-foreground" />
              <div class="min-w-0">
                <h2 class="m-0 text-base font-semibold wrap-anywhere">
                  {offer.bundle ? t.receive.sent.what : offer.name}
                </h2>
                <p class="m-0 flex flex-wrap gap-x-1.5 text-muted-foreground">
                  <span>{formatBytes(offer.size, lang)}</span>
                  {!offer.bundle && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span class="wrap-anywhere">{offer.type || t.common.typeMissing}</span>
                    </>
                  )}
                </p>
              </div>
            </div>
          )}
      <div class={`${stage} ${offer.text || head === false ? "" : "border-t border-border pt-4"}`}>
        {children}
      </div>
    </div>
  );
}

/**
 * How the file travels: the drawing, the sentence that says the same, and the connection line.
 * Set apart from the step's action so it reads as reassurance, not as more to do.
 */
function Trust({ children }: { children: ComponentChildren }) {
  return <div class="mt-8 rounded-2xl bg-muted/50 p-4">{children}</div>;
}

/** How the file is encrypted, on the trust card above the connection line, and once it has arrived its checked SHA-256. */
function Encryption({ emailed, sha256 }: { emailed: boolean; sha256?: string | undefined }) {
  const { t } = useI18n();
  return (
    <div class="mt-3 text-[0.9rem]">
      <p class="m-0 font-medium">{t.receive.encryptionLabel}</p>
      <p class="mt-1 mb-0 text-muted-foreground">
        {emailed ? t.receive.encryptionEmailed : t.receive.encryption}
      </p>
      {sha256 && (
        <>
          <p class="mt-3 mb-0 font-medium">{t.receive.sha256Checked}</p>
          <code class="mt-1 block text-[0.8rem] break-all text-muted-foreground">{sha256}</code>
        </>
      )}
    </div>
  );
}

/** The native progress bar, kept for its role and value, drawn as a rounded emerald track. */
const progressBar =
  "h-2 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-emerald-600 [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-emerald-600 [&::-webkit-progress-value]:transition-[width] motion-reduce:[&::-webkit-progress-value]:transition-none";

/** Which problem to show. Text comes from the dictionary at render time, so a language switch re-renders it. */
type ProblemKey = keyof Messages["receive"]["problems"];

type ProblemText = { title: string; body: string; detail?: string };

/** `bundle`: a file or a secret sent as a bundle, offered before its list of items arrives (decision 0111). */
type Offer = FileOffer & { text: boolean; bundle?: true };

export type View =
  | { s: "connecting"; asking?: true; waiting?: true }
  | { s: "verify"; to: string; asked: boolean; sending: boolean; result: CodeResult | undefined }
  | { s: "check"; number: string | undefined; said?: boolean }
  | { s: "refused"; problem: ProblemKey; text?: boolean; bundle?: true }
  | { s: "offer"; offer: Offer }
  | { s: "receiving"; offer: Offer; bytes: number; left?: number | undefined }
  /**
   * After Receive, a sent bundle's file waits for the save dialog, or its files for the folder
   * picker (`folder`): its activation lapsed, or the recipient closed it. `file`: the one file's
   * name, when it came with a secret and the offer is still the bundle's.
   */
  | { s: "save"; offer: Offer; folder?: true; file?: string }
  | {
      s: "done";
      offer: Offer;
      blob: Blob | undefined;
      sha256: string;
      /** A bundle's items, each under its field's label (decision 0109), or a sent bundle's, unlabelled. */
      items?: DoneItem[];
      /** A sent bundle's files without a blob went into the folder the recipient picked. */
      folder?: true;
    }
  /** `bundle`: a sent bundle declined before its list of items said whether it was a file or a secret. */
  | { s: "declined"; bundle?: true }
  | { s: "failed"; problem: ProblemKey; text?: boolean; bundle?: true };

/**
 * A received bundle's item; a sent bundle's file saved by the browser has no blob. `saved`: its
 * Download was pressed.
 */
type DoneItem = Omit<BundleItem, "blob"> & { blob?: Blob; saved?: true };

type Attempt = {
  abort: AbortController;
  signaling: SignalingClient;
  peer?: Peer;
  /** A group request's sender offered a bundle larger than its texts can be, so the offer was declined. */
  mismatch?: boolean;
  /** A request's sender key for this attempt, which the page's first take (its own under the cap, or Receive) pins. */
  senderKey?: string;
  /** Set once the data channel opened; signaling problems no longer matter then. */
  channelOpen: boolean;
  /** Set once a signal from the sender arrived, so the sender took this join. */
  heardSender: boolean;
  /** Set once the offer turned out to be a text, so later problems use text wording. */
  text: boolean;
  /** Set while a sent bundle's item is unknown, so later problems use neutral wording (decision 0111). */
  bundle?: boolean | undefined;
  /** Set once the sender's offer arrived. */
  offered?: boolean;
  /** Set once the recipient accepted and the file started arriving. */
  receiving: boolean;
  /** Set once the channel opened with a part an earlier attempt kept, until a different offer discards it. */
  resuming?: boolean;
  /** The server said the sender is gone while the file was arriving. */
  hostGone: boolean;
  /** The sender refused our relay for this attempt, as the server's `joined` said. */
  relayRefused: boolean;
  /** Nothing had connected RELAY_FALLBACK_MS after the answer, and this page had no relay to add. */
  stalled?: boolean;
  /** The server said a relay is up that the sender could allow (`turn-up`). */
  relayUp?: boolean;
  /** Waiting for the sender to allow our relay: no connect timeout, and a lost peer changes nothing. */
  asking?: boolean;
  /** Set once the data channel opened with the safety number on. */
  check?: boolean;
  /**
   * The page joins again once the channel was open: the sender asked for it (`refused` with
   * `turn`), or the channel is stuck on "connecting". The transfer is aborted, and receiveFile's
   * rejection, which hands back the kept part, starts the new attempt.
   */
  rejoining?: boolean;
  /** receiveFile rejected with a lost connection and the attempt waits for `host-gone` (lost()). */
  receiveFailed?: boolean;
  /** A request page's join waits for its sender: from the `join` with `wait` until `joined` (decision 0074). */
  parked?: boolean;
  /** Set once the attempt reached its final view. Later events are ignored. */
  ended: boolean;
  /** The final view, set when finish() ends the attempt. */
  ending?: View;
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
  /** The recipient said the numbers differ, so whatever ends the attempt now ends it as "differed". */
  saidDiffers?: boolean;
  /** Set when this page sends a code; only then may a `token` answer it. */
  codeSent?: boolean;
  timers: Array<ReturnType<typeof setTimeout>>;
};

/** How long to wait for `host-gone` after the peer drops, to tell "offline" from "failed". */
const HOST_GONE_GRACE_MS = 1000;
/**
 * How long the peer stays up after DECLINE or RECEIPT for the sender to close it, and a group's
 * delivered or cut pairing keeps its socket for the sender to let go of the link (decisions 0124
 * and 0125).
 */
const LINGER_MS = 5000;
/** How long to wait for the data channel before giving up on the sender. */
const CONNECT_TIMEOUT_MS = 30_000;
/** How many new attempts follow a socket that drops after opening, or a channel stuck on "connecting", before giving up. */
const MAX_REJOINS = 4;
/**
 * How many new attempts `refused` with `turn` starts by itself before the recipient's next click.
 * Counted apart from MAX_REJOINS (decision 0036), since our server can forge the message.
 */
const MAX_TURN_RESTARTS = 4;
/** How long to wait before asking again after the server refuses with `starting`. */
const STARTING_RETRY_MS = 1000;
/** How long a request page waits before parking again after `busy` (decision 0074). */
const BUSY_RETRY_MS = 5000;
/** A one-to-one request's connection open this long starts the count of rejoins over (decision 0131). */
const STEADY_MS = 10_000;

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
  const { t, lang } = useI18n();
  // On a request, the Request a file page's title is the page's h1, so each step's heading is an h2 under it.
  const Heading = request ? "h2" : "h1";
  // On a request, the page sits in the request's card (FID-775), so its headings are the card's lines.
  const headingClass = request ? "mt-3 mb-0 text-[1.05rem] font-semibold wrap-anywhere" : "";
  const group = request?.onSubmission !== undefined;
  // Every request answer is a bundle (decision 0114). A form of several fields, or a group's, is
  // held in memory and checked by readBundle before RECEIPT (decision 0109); a one-to-one request
  // of one field streams after the page's first take (its own under the cap, or Receive), as a sent
  // bundle does (decision 0114 point 4).
  const memory = request !== undefined && (request.fields.length > 1 || group);
  const oneToOne = request?.onSubmission ? undefined : request;
  const problemFor = (view: {
    problem: ProblemKey;
    text?: boolean;
    bundle?: true;
  }): ProblemText => {
    const problems: Record<ProblemKey, ProblemText> = view.text
      ? { ...t.receive.problems, ...t.secret.problems }
      : view.bundle
        ? { ...t.receive.problems, ...t.receive.sent.problems }
        : t.receive.problems;
    return problems[view.problem];
  };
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
  const [canAskToNotify, setCanAskToNotify] = useState(false);
  const [notifyAnswer, setNotifyAnswer] = useState<"on" | "blocked" | undefined>(undefined);
  const notifyId = useId();
  // When the answer replaces the button, it takes the focus the button (or nothing) held.
  useEffect(() => {
    const active = document.activeElement;
    if (
      notifyAnswer &&
      (active === document.body || active === document.getElementById(`${notifyId}-me`))
    ) {
      document.getElementById(`${notifyId}-answer`)?.focus();
    }
  }, [notifyAnswer]);
  // Never during prerender.
  useEffect(() => setCanAskToNotify(notifyPermission() === "default"), []);
  const [path, setPath] = useState<OpenPath | undefined>(undefined);
  const attemptRef = useRef<Attempt | undefined>(undefined);
  // A group's page paired once: it handles that one pairing (decision 0118 point 4).
  const pairedRef = useRef(false);
  const codeAsked = useRef<string | undefined>(undefined);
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
  // The sender granted our relay for this page's one link: kept through Try again, and in the
  // tab's session storage through a reload (FID-719).
  const grantedRef = useRef(false);
  const discardKept = () => {
    const kept = keptRef.current;
    keptRef.current = undefined;
    void kept?.sink.abort();
  };

  // Attempts whose peer lingers after DECLINE or RECEIPT, and the socket a group's delivered or
  // cut one holds, each with the timer that closes them. A group's page starts its next attempt
  // meanwhile, so pagehide closes these as well as the current one. Unmount leaves them to their
  // timers, so RECEIPT still reaches the sender after Stop or the last submission.
  const lingering = useRef(new Map<Attempt, ReturnType<typeof setTimeout>>());

  const closePeer = (attempt: Attempt) => {
    if (attempt.peer) {
      attempt.peer.close();
      trace({ t: "peer-closed", ...(link && { link: link.linkId }) });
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
      lingering.current.set(
        attempt,
        setTimeout(() => {
          lingering.current.delete(attempt);
          void signaling.close();
          closePeer(attempt);
        }, LINGER_MS),
      );
    } else {
      for (const timer of attempt.timers) {
        clearTimeout(timer);
      }
      closePeer(attempt);
    }
  };

  // `turnRestarts` counts the attempts started by `refused` with `turn` since the last click.
  // `reparks` counts a request page's parks again after a closed socket in a row. Every other
  // start, among them the park after `host-gone`, which follows a `joined`, counts from 0 again.
  const start = (rejoins = 0, turnRestarts = 0, reparks = 0) => {
    if (!link || preview) {
      return;
    }
    const { linkId, mark } = link;
    // A request's is derived once its sender's key arrives on each pairing.
    let { secret } = link;
    const previous = attemptRef.current;
    if (previous && !previous.ended) {
      release(previous);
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

    // A fresh ID per attempt, so the sender's refusal can name the attempt it refuses.
    const attemptId = encodeBase64url(crypto.getRandomValues(new Uint8Array(LINK_ID_BYTES)));
    const signaling = connectSignaling({
      url: defaultSignalingUrl(),
      onMessage: (...args) => {
        const event = fromMessage(...args);
        if (event) {
          trace(event);
        }
      },
    });
    const attempt: Attempt = {
      abort: new AbortController(),
      signaling,
      channelOpen: false,
      heardSender: false,
      text: false,
      receiving: false,
      hostGone: false,
      relayRefused: false,
      ...(request && { parked: true }),
      ended: false,
      timers: [],
    };
    attemptRef.current = attempt;
    setPicking(false);
    setPath(undefined);
    setView(request ? { s: "connecting", waiting: true } : { s: "connecting" });

    const current = () => attemptRef.current === attempt && !attempt.ended;
    const lostMessage = () => peerLostProblem(attempt);
    // A one-to-one request's link is this page's own, so there is no new one to ask the sender for.
    const offlineMessage = () =>
      oneToOne ? "senderLeft" : attempt.receiving ? "offlineReceiving" : "offline";
    const finish = (next: View, linger = false) => {
      if (!current()) {
        return;
      }
      // A one-to-one request whose connection ended before the sender's offer waits again, as after
      // `host-gone`, within both limits (decision 0131).
      if (
        oneToOne &&
        "problem" in next &&
        next.problem === "lost" &&
        !attempt.offered &&
        rejoins < MAX_REJOINS &&
        turnRestarts < MAX_TURN_RESTARTS
      ) {
        start(rejoins + 1, turnRestarts);
        return;
      }
      // Both a delivered sender and one that receiveFile cut let go of the link; on a group, only
      // the cut ends as "declined". While `waiting`, no socket holds the pairing, so nothing to hold.
      const letsGo = next.s === "done" || next.s === "declined";
      release(attempt, linger, group && letsGo && !attempt.hostGone && !waiting);
      attempt.ending = next;
      // A group's page that paired is done, and its card drops it. One that hasn't parks again
      // after BUSY_RETRY_MS, so a server that keeps failing it gets no loop without a pause.
      const endsAll = "problem" in next && endsGroup(next.problem);
      if (request?.onSubmission && endsAll) {
        request.onFailed();
      }
      if (request?.onSubmission && !endsAll) {
        discardKept();
        if (pairedRef.current) {
          request.onEnded();
          return;
        }
        setView({ s: "connecting", waiting: true });
        attempt.timers.push(
          setTimeout(() => attemptRef.current === attempt && start(), BUSY_RETRY_MS),
        );
        return;
      }
      if (!keepsPart(attempt)) {
        discardKept();
      }
      setView(
        next.s === "refused" || next.s === "failed"
          ? {
              ...next,
              ...(attempt.text && { text: true }),
              ...(attempt.bundle && { bundle: true }),
            }
          : next,
      );
    };
    attempt.stop = () => finish({ s: "failed", problem: "stopped" });
    // The peer dropped, or never connected (ICE failed). If the sender's tab
    // closed, `host-gone` arrives within moments of the drop, before or after
    // it; wait for it so the message says why.
    const lost = () => {
      // While asking, the dead peer is kept until the sender answers or goes away. While joining
      // again, receiveFile's rejection starts the new attempt.
      if (!current() || keepsDeadPeer(attempt) || attempt.rejoining) {
        return;
      }
      if (attempt.saidDiffers) {
        finish({ s: "failed", problem: "differed" });
        return;
      }
      if (attempt.hostGone) {
        finish({ s: "refused", problem: offlineMessage() });
        return;
      }
      attempt.abort.abort(new Error("connection lost"));
      attempt.timers.push(
        setTimeout(() => {
          // A `turn` that arrived meanwhile hands the attempt to receiveFile's rejection.
          if (endsAttempt(attempt)) {
            finish({ s: "failed", problem: lostMessage() });
          }
        }, HOST_GONE_GRACE_MS),
      );
    };
    // A short transfer can end before the path resolves, so this checks the attempt, not current().
    const showPath = (resolved: OpenPath) => {
      if (attemptRef.current !== attempt) {
        return;
      }
      setPath(resolved);
      trace({ t: "path", path: resolved, link: linkId });
    };
    const outdated = (reason: "outdated" | "peer-outdated") =>
      finish({ s: "refused", problem: reason === "outdated" ? "outdated" : "senderOutdated" });
    // Without it, a sender whose signals never arrive leaves "Connecting…" up for good.
    let connectTimer: ReturnType<typeof setTimeout> | undefined;
    const armConnectTimeout = () => {
      clearTimeout(connectTimer);
      connectTimer = setTimeout(() => {
        if (!attempt.channelOpen) {
          finish({ s: "failed", problem: attempt.peer ? lostMessage() : "server" });
        }
      }, CONNECT_TIMEOUT_MS);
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
          finish({ s: "failed", problem: lostMessage() });
        }
      }, GROUP_OFFER_MS);
      attempt.timers.push(offerTimer);
    };
    // A group's page that paired parks again only for the same sender, such as after `refused` with
    // `turn`. Its card still counts it as paired, so a sender that never comes back can't keep it.
    if (pairedRef.current) {
      armOfferLimit();
    }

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
    /** From each stall until the connection is connected again: a `join` sent then may have gone onto a dead socket. */
    const restart = createRestartWatch();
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
          ? { t: "join", link: linkId, attempt: attemptId, token }
          : attempt.parked
            ? { t: "join", link: linkId, attempt: attemptId, wait: true, ...(group && { group }) }
            : { t: "join", link: linkId, attempt: attemptId },
      );
    };
    if (!request) {
      void deriveSignalKey(secret, linkId).then(
        (key) => {
          signalKey = key;
          ask();
        },
        () => finish({ s: "failed", problem: "server" }),
      );
    }
    // finish() and ask() do nothing once a newer attempt started or this one ended.
    void recipientCertificate().then(
      (made) => {
        certificate = made;
        ask();
      },
      (error: unknown) => finish({ s: "failed", problem: certificateProblem(error) }),
    );
    signaling.onOpen(() => {
      // Before the `resume` or `join` below, which the log reads against this socket.
      trace({ t: "socket-open" });
      if (!current()) {
        return;
      }
      opened = true;
      const action = onSocketOpen({
        channelOpen: attempt.channelOpen,
        hasToken: resumeToken !== undefined,
      });
      if (action === "resume" && resumeToken !== undefined) {
        signaling.send({ t: "resume", link: linkId, attempt: attemptId, token: resumeToken });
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
          aborted: attempt.abort.signal.aborted,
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
          finish({ s: "failed", problem: lostMessage() });
          break;
        case "repark": {
          // Waiting for the sender has no limit, so this is no failed attempt. The old client
          // stops retrying, and the new attempt first waits the signaling client's own jittered
          // backoff (up to 1 s, doubling to 30 s), counted over the closes since the last
          // `joined`: each park opens a new client, whose own backoff starts again from nothing,
          // so a server or proxy that keeps closing the socket would get a loop without a pause.
          signalingClosed = true;
          signaling.close();
          const next = reparks + 1;
          attempt.timers.push(
            setTimeout(() => {
              if (current()) {
                start(rejoins, turnRestarts, next);
              }
            }, retryDelay(reparks)),
          );
          break;
        }
        case "restart":
          if (rejoins < MAX_REJOINS) {
            start(rejoins + 1, turnRestarts);
          } else {
            finish({ s: "failed", problem: "server" });
          }
          break;
      }
    };
    signaling.onClose(({ code, byClient }) => {
      trace({ t: "socket-closed", code });
      // While joining again the new attempt opens its own socket.
      if (byClient || !current() || attempt.rejoining) {
        return;
      }
      if (!opened) {
        // The client retries; CONNECT_TIMEOUT_MS bounds the wait.
        return;
      }
      without(resumeToken !== undefined);
    });
    const pair = (joined: JoinedMessage, key: CryptoKey, made: RTCCertificate) => {
      const withRelay = relayFromStart({
        turn: joined.turn,
        turnRestarts,
        granted: grantedRef.current || readGrant(linkId),
      });
      // TURN on an attempt a `turn` started can only come from a grant.
      if (withRelay) {
        grantedRef.current = true;
        storeGrant(linkId);
      }
      attempt.peer = createRecipientPeer({
        signaling,
        linkId,
        attempt: attemptId,
        signalKey: key,
        certificate: made,
        iceServers: joined.iceServers,
        relayFromStart: withRelay,
        onSetupStalled: () => {
          attempt.stalled = true;
          if (current() && waitsForRelay(attempt)) {
            attempt.asking = true;
            clearTimeout(connectTimer);
            setView({ s: "connecting", asking: true });
          }
        },
        onOpen: (channel, info) => {
          void info.path.then(showPath);
          onOpen(channel, info);
        },
        onPath: showPath,
        onRelayAdded: () => trace({ t: "relay-added", link: linkId }),
        // The same `join` again, token included (decision 0031). After `host-gone` it would
        // be a new pairing with the sender's new socket, so then nothing is sent.
        // False tells the peer that no `join` goes now or later (decision 0039).
        onStalled: () => {
          if (
            signalingClosed ||
            !joinsAgain({
              current: current(),
              hostGone: attempt.hostGone,
              aborted: attempt.abort.signal.aborted,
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
          trace({ t: "peer-closed", link: linkId });
          return reason === "unsupported"
            ? finish({ s: "failed", problem: "browser" })
            : reason === "outdated" || reason === "peer-outdated"
              ? outdated(reason)
              : lost();
        },
      });
    };
    // A request's pairing (decision 0063): from `joined` until its first `relay`, the sender's key.
    let awaitingKey: JoinedMessage | undefined;
    // From that key until the peer exists; the signals after the key wait for it, in order.
    let pairing: Promise<void> | undefined;
    const pairWith = async (own: ReceiveRequest, joined: JoinedMessage, data: string) => {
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
        finish({ s: "failed", problem: "badSender" });
        return;
      }
      if (!own.onSubmission) {
        if (!own.accept(key)) {
          finish({ s: "failed", problem: "taken" });
          return;
        }
        own.onSenderKey(key);
      }
      // A group's page counts as paired only now: a sender that refuses the join, or stays hosted
      // after its submission, never sends a key, so such a pairing parks this page again after
      // BUSY_RETRY_MS instead of having the card park a fresh join at once (decision 0118 point 4).
      if (own.onSubmission) {
        if (!pairedRef.current) {
          pairedRef.current = true;
          own.onPaired();
        }
        armOfferLimit();
      }
      attempt.senderKey = key;
      secret = derived.secret;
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
            storeToken(linkId, undefined);
            if (mark) {
              ask();
            } else {
              finish({ s: "refused", problem: "unbound" });
            }
            break;
          }
          // Someone else may host this link ID now, without the code that guards the emailed one.
          if (!message.to) {
            storeToken(linkId, undefined);
            finish({ s: "refused", problem: "unbound" });
            break;
          }
          const token = readToken(linkId);
          if (token) {
            join(token);
            break;
          }
          // Time on the code step must not use up the attempts a dropped connection gets.
          rejoins = 0;
          // The code step has no deadline; `join` arms it again.
          clearTimeout(connectTimer);
          const to = message.to;
          setView((v) =>
            v.s === "verify"
              ? v
              : {
                  s: "verify",
                  to,
                  asked: codeAsked.current === linkId,
                  sending: false,
                  result: undefined,
                },
          );
          break;
        }
        case "code":
          if (current() && message.link === linkId) {
            const { result } = message;
            setView((v) => (v.s === "verify" ? { ...v, sending: false, result } : v));
            // The binding may be gone: the gate answers with no address if so.
            if (!joinSent && (result === "failed" || result === "expired")) {
              ask();
            }
          }
          break;
        case "token":
          if (!current() || message.link !== linkId || joinSent || !attempt.codeSent) {
            break;
          }
          attempt.codeSent = false;
          storeToken(linkId, message.token);
          codeAsked.current = undefined;
          setView({ s: "connecting" });
          join(message.token);
          break;
        case "joined": {
          const action = joinedAction({
            current: current(),
            ours: message.link === linkId && message.attempt === attemptId,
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
            setView({ s: "connecting" });
          } else if (signalKey) {
            pair(message, signalKey, certificate);
          }
          break;
        }
        case "turn-up":
          if (current() && message.link === linkId && message.attempt === attemptId) {
            attempt.relayUp = true;
          }
          break;
        case "resume": {
          // A token arrives when the connection opened and answers each `resume`; none refuses one.
          const action = resumeAction({
            current: current(),
            ours: message.link === linkId && message.attempt === attemptId,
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
              aborted: attempt.abort.signal.aborted,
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
              grantedRef.current = true;
              storeGrant(linkId);
              start(rejoins, turnRestarts + 1);
            } else if (next === "rejoin") {
              attempt.rejoining = true;
              if (attempt.receiveFailed) {
                // receiveFile already rejected, during lost()'s wait for `host-gone`, and
                // keptRef holds its part.
                start(rejoins, turnRestarts + 1);
              } else {
                // Its rejection keeps the part and then starts the new attempt.
                attempt.abort.abort(new Error("joining again"));
              }
            } else if (next === "fail") {
              finish({ s: "failed", problem: lostMessage() });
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
            finish({ s: "failed", problem: "differed" });
          } else if (attempt.heardSender) {
            finish({ s: "failed", problem: lostMessage() });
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
                message.reason === "busy" ? BUSY_RETRY_MS : STARTING_RETRY_MS,
              ),
            );
          } else if (oneToOne && message.reason === "busy" && !keptRef.current) {
            // The sender hasn't noticed yet that the last connection dropped (decision 0131).
            attempt.timers.push(
              setTimeout(() => current() && start(rejoins, turnRestarts), BUSY_RETRY_MS),
            );
          } else if (message.reason !== "starting") {
            // retriesRefusal always takes `starting`.
            finish(
              message.reason === "drop"
                ? { s: "failed", problem: lostMessage() }
                : refusedProblem(message.reason, keptRef.current !== undefined),
            );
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
              aborted: attempt.abort.signal.aborted,
              // A group's page ends the attempt, and finish() tells its card it ended.
              request: request !== undefined && !group,
            })
          ) {
            case "remember":
              attempt.hostGone = true;
              break;
            case "repark":
              if (current()) {
                start(rejoins, turnRestarts);
              }
              break;
            case "end":
              finish({ s: "refused", problem: offlineMessage() });
              break;
          }
          break;
        case "error": {
          const problem = errorProblem(attempt, message.code);
          if (problem === "oldServer") {
            finish({ s: "refused", problem });
          } else if (problem) {
            finish({ s: "failed", problem });
          }
          break;
        }
        default:
          break;
      }
    });

    const onOpen = (channel: RTCDataChannel, info: PeerOpenInfo) => {
      if (!current()) {
        return;
      }
      // receiveFile owns the kept part from here, so this attempt's own ending can't abort it while in use.
      const resumable = keptRef.current;
      keptRef.current = undefined;
      if (resumable) {
        attempt.resuming = true;
      }
      attempt.channelOpen = true;
      if (oneToOne) {
        attempt.timers.push(
          setTimeout(() => {
            rejoins = 0;
          }, STEADY_MS),
        );
      }
      attempt.check = info.check;
      // A Safety-number request's page compares this connection's number (decision 0120).
      const senderKey = attempt.senderKey;
      if (oneToOne?.number && oneToOne.onNumber && senderKey !== undefined) {
        const { onNumber } = oneToOne;
        const { signal } = attempt.abort;
        void info.checkNumber.then(
          (number) => !signal.aborted && onNumber(senderKey, number),
          () => {},
        );
        signal.addEventListener("abort", () => onNumber(senderKey, undefined), { once: true });
      }
      if (attempt.asking) {
        // ICE connected after the waiting view went up: drop the waiting text.
        setView({ s: "connecting" });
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
        attempt.text = offered.text;
        attempt.bundle = offered.bundle;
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
      attempt.openBundle = (entries) =>
        new Promise((resolve, reject) => {
          const { signal } = attempt.abort;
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
            attempt.save = undefined;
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
            attempt.save = undefined;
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
            attempt.save = undefined;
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
                  attempt.save = pick;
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
            attempt.confirm = resolve;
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
      // Chromium has applied every open by the time a message arrives, so one that arrives while
      // readyState reads "connecting" means it stays so and nothing can be sent: join again, as
      // after `refused` with `turn` (decision 0139). Not with the sender's safety number, where a new
      // connection is another guess, nor on a group's link, whose card already parked a join that
      // takes this sender.
      let stuck = false;
      channel.addEventListener(
        "message",
        () => {
          if (channel.readyState !== "connecting") {
            return;
          }
          if (info.check || group || rejoins >= MAX_REJOINS) {
            lost();
            return;
          }
          stuck = true;
          attempt.rejoining = true;
          attempt.abort.abort(new Error("joining again"));
        },
        { signal: attempt.abort.signal },
      );
      receiveFile({
        channel,
        maxMessageSize: info.maxMessageSize,
        secret,
        attempt: attemptId,
        signal: attempt.abort.signal,
        ...(confirm && { confirm }),
        ...(resumable && { resumable }),
        ...(request && { fields: request.fields, group }),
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
                attempt.mismatch = true;
                resolve(undefined);
                return;
              }
              startReceiving(offerOf(received), 0);
              resolve(new BlobSink());
              return;
            }
            const offer = offerOf(received);
            attempt.decide = (sink) => {
              attempt.decide = undefined;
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
              attempt.unasked = true;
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
              attempt.bundle = undefined;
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
            finish({ s: "failed", problem: "differed" });
          } else if (attempt.mismatch) {
            finish({ s: "failed", problem: "mismatch" });
          } else if (result.type === "declined") {
            finish({ s: "declined", ...(offered?.bundle && { bundle: true }) }, true);
          } else if (result.type === "received" && offered && submitted && request?.onSubmission) {
            // RECEIPT went out, so its sender heard "delivered": it counts even if the page
            // stopped or the peer dropped meanwhile.
            request.onSubmission({ from: offered.from, items: submitted });
            finish({ s: "done", offer: offered, blob: undefined, sha256: "" }, true);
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
            finish(
              {
                s: "done",
                offer: offered,
                blob: result.blob,
                sha256,
                ...(listed && { items: listed }),
                ...(sent?.folder && { folder: true }),
              },
              true,
            );
          }
        },
        (error: unknown) => {
          const kept = error instanceof ReceiveError ? error.resumable : undefined;
          // Not current(): a refusal or the grace timer can end the attempt as failed before this lands.
          // A group's submission is never resumed (decision 0108 point 3).
          if (kept && attemptRef.current === attempt && keepsPart(attempt) && !group) {
            keptRef.current = kept;
          } else {
            void kept?.sink.abort();
          }
          const reason = error instanceof ReceiveError ? error.reason : "connection";
          // RECEIPT went out for a mismatch: linger so it reaches the sender.
          if (reason === "checksum") {
            finish({ s: "failed", problem: "checksum" }, true);
          } else if (reason === "mismatch") {
            // A bundle that doesn't answer the form: nothing is kept, and the link serves the next sender.
            if (current()) {
              oneToOne?.unpin();
            }
            finish({ s: "failed", problem: "mismatch" });
          } else if (reason === "invalid") {
            finish({ s: "failed", problem: "invalid" });
          } else if (reason === "save") {
            finish({ s: "failed", problem: "save" });
          } else if (reason === "outdated" || reason === "peer-outdated") {
            outdated(reason);
          } else if (attempt.rejoining && current()) {
            // Only now, with the part kept above: start() hands it to the new attempt. A stuck channel
            // isn't counted in turnRestarts, which also makes the new attempt start with our relay.
            if (stuck) {
              start(rejoins + 1, turnRestarts);
            } else {
              start(rejoins, turnRestarts + 1);
            }
          } else {
            attempt.receiveFailed = true;
            lost();
          }
        },
      );
    };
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
    start();
    // Once the page is really going, close the peer so the sender hears it now, not when ICE
    // consent runs out about 15 s later. Unless the page may come back from the back-forward
    // cache, also close signaling with 1000, so the server frees the attempt at once instead of
    // holding it for a takeover (0033).
    const onPageHide = (event: PageTransitionEvent) => {
      for (const [old, timer] of lingering.current) {
        clearTimeout(timer);
        void old.signaling.close();
        closePeer(old);
      }
      lingering.current.clear();
      const attempt = attemptRef.current;
      // An ended one's peer is closed, or was lingering and closed above.
      if (attempt && !attempt.ended) {
        closePeer(attempt);
      }
      if (!event.persisted) {
        attempt?.signaling.close();
      }
    };
    addEventListener("pagehide", onPageHide);
    return () => {
      removeEventListener("pagehide", onPageHide);
      const attempt = attemptRef.current;
      // An ended attempt's timers check attemptRef, so they do nothing once it is cleared.
      attemptRef.current = undefined;
      if (attempt && !attempt.ended) {
        release(attempt);
      }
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
    const decide = attemptRef.current?.decide;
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
  const take = (attempt: Attempt, size: number, unasked?: true) => {
    if (!attempt.decide || attempt.ended || attempt.abort.signal.aborted) {
      return;
    }
    if (memory) {
      attempt.decide(new BlobSink());
      return;
    }
    const sink = new BundleSink({
      size,
      // A one-field request's answer holds one item (decision 0114 point 4); a send up to MAX_ITEMS.
      maxItems: request ? 1 : MAX_ITEMS,
      // A resumed attempt opens the item sinks of a bundle an earlier one accepted.
      open: (entries) =>
        attemptRef.current?.openBundle?.(entries) ?? Promise.reject(new Error("attempt ended")),
    });
    sentRef.current = { sink, ...(unasked && { memory: unasked }) };
    attempt.decide(sink);
  };

  const onReceive = () => {
    const attempt = attemptRef.current;
    if (view.s !== "offer" || !attempt?.decide || holdFile) {
      return;
    }
    userStep.current = true;
    take(attempt, view.offer.size, attempt.unasked ? true : undefined);
  };

  // A held one-to-one answer under the cap is taken once holdFile lets it go (decision 0121).
  useEffect(() => {
    const attempt = attemptRef.current;
    if (!holdFile && view.s === "offer" && attempt?.unasked) {
      take(attempt, view.offer.size, true);
    }
  }, [holdFile, view]);

  const onSave = () => {
    if (view.s === "save") {
      attemptRef.current?.save?.();
    }
  };

  const onStop = () => attemptRef.current?.stop?.();

  const onCheck = (matches: boolean) => {
    const attempt = attemptRef.current;
    if (view.s !== "check" || !attempt?.confirm || attempt.ended) {
      return;
    }
    attempt.saidDiffers = !matches;
    if (!matches) {
      discardKept();
    }
    attempt.confirm(matches);
    attempt.confirm = undefined;
    setView({ ...view, said: matches });
    focusHeading(root.current, Heading, true);
  };

  const onSendCode = () => {
    const attempt = attemptRef.current;
    if (view.s !== "verify" || view.sending || !attempt || !link?.mark) {
      return;
    }
    codeAsked.current = link.linkId;
    setView({ ...view, asked: true, sending: true, result: undefined });
    attempt.signaling.send({ t: "send-code", link: link.linkId, mark: link.mark });
  };

  const onCode = (event: Event) => {
    event.preventDefault();
    const attempt = attemptRef.current;
    if (view.s !== "verify" || !attempt || !link?.mark) {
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
    attempt.codeSent = true;
    attempt.signaling.send({ t: "code", link: link.linkId, code, mark: link.mark });
  };

  if (!link) {
    return (
      <Page tall>
        <Problem {...t.receive.problems.badLink} />
      </Page>
    );
  }

  const emailed = link?.mark !== undefined;

  const waitAgain = (
    <Button
      type="button"
      size="lg"
      onClick={() => {
        // A new sender never continues another sender's file.
        oneToOne?.unpin();
        discardKept();
        startAgain();
      }}
    >
      {t.receive.waitAgain}
    </Button>
  );

  let body: VNode;
  switch (view.s) {
    case "connecting":
      body = request ? (
        // In the request's card: what it waits for, field by field.
        <>
          <Heading class={headingClass}>
            {view.waiting ? t.receive.waiting.title : t.receive.connecting}
          </Heading>
          <p class="mt-1 mb-0 text-[0.9rem] text-muted-foreground empty:sr-only" role="status">
            {view.asking && t.receive.askingRelay}
          </p>
          <ul class="m-0 mt-3 flex list-none flex-col gap-2 p-0">
            {request.fields.map((f, i) => (
              <li key={i} class="flex items-center gap-2 wrap-anywhere">
                <Icon
                  name={f.kind === "file" ? "file" : f.kind === "choice" ? "check" : "tag"}
                  class="size-4 text-muted-foreground"
                />
                {f.label}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          {/* The offer's line with the sender's name, hidden, keeping its place. */}
          <p class={`${fromLabel} invisible`}>
            {t.receive.from(t.common.sender)} · {t.receive.notVerified}
          </p>
          <div class="mb-2">
            <Heading class={`${headingClass} m-0`}>
              {view.waiting ? t.receive.waiting.title : t.receive.connecting}
            </Heading>
            {/* Always there, so a screen reader announces the text when it appears. Focus stays put. */}
            <p class="mt-1 mb-0 text-muted-foreground empty:sr-only" role="status">
              {view.asking ? t.receive.askingRelay : view.waiting && t.receive.waiting.body}
            </p>
          </div>
          {/* Where the offer will be, the same shape, so it arrives without the page jumping. Nothing to read. */}
          <div class={`${fileBox} flex flex-col gap-4`} aria-hidden="true">
            <span class="flex items-center gap-3">
              <span class="size-8 flex-none animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
              {/* Two lines of text high, like the file's name and type. */}
              <span class="flex flex-1 flex-col">
                <span class="flex h-6 items-center">
                  <span class="h-4 w-2/3 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                </span>
                <span class="flex h-6 items-center">
                  <span class="h-4 w-1/3 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                </span>
              </span>
            </span>
            <span class={`${stage} border-t border-border pt-4`}>
              <span class="h-10 w-40 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
            </span>
          </div>
        </>
      );
      break;
    case "verify": {
      const { verify } = t.receive;
      const isError = !view.sending && view.result !== undefined && view.result !== "sent";
      body = (
        <>
          <Heading class={headingClass}>{verify.title}</Heading>
          <p class={lede}>{verify.body(view.to)}</p>
          <Button
            type="button"
            size="lg"
            variant={view.asked ? "outline" : "default"}
            onClick={onSendCode}
          >
            {verify.send}
          </Button>
          {view.asked && (
            <form class={`mt-6 ${formRows}`} onSubmit={onCode} noValidate>
              <div class={field}>
                <Label htmlFor="code">{verify.codeLabel}</Label>
                <Input
                  id="code"
                  name="code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  required
                  className="w-36"
                  aria-invalid={view.result === "wrong" ? "true" : "false"}
                  aria-describedby="code-note"
                />
              </div>
              <Button type="submit" size="lg">
                {verify.submit}
              </Button>
            </form>
          )}
          <p
            id="code-note"
            class={isError ? "mt-3 text-destructive" : `mt-3 ${caption}`}
            aria-live="polite"
          >
            {view.sending ? verify.sending : view.result && verify.results[view.result]}
          </p>
        </>
      );
      break;
    }
    case "check": {
      const { check } = t.receive;
      body = (
        <>
          <Heading class={headingClass}>{check.heading}</Heading>
          <div class={`${fileBox} flex min-h-24 flex-col justify-center gap-4`}>
            <CheckNumber number={view.number} />
            {view.number && view.said === undefined && (
              <>
                <p class="m-0">{check.read}</p>
                <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                  <Button type="button" size="lg" onClick={() => onCheck(true)}>
                    {check.matches}
                  </Button>
                  <Button type="button" size="lg" variant="outline" onClick={() => onCheck(false)}>
                    {check.differs}
                  </Button>
                </div>
              </>
            )}
            <p class={`m-0 empty:sr-only ${caption}`} role="status">
              {view.said && check.waiting}
            </p>
          </div>
          <p class={caption}>{check.why}</p>
          <p class={caption}>{check.expires}</p>
        </>
      );
      break;
    }
    case "refused":
      body = (
        <>
          <Problem {...problemFor(view)} heading={Heading} />
          {view.problem === "senderLeft" && waitAgain}
        </>
      );
      break;
    case "offer":
    case "save":
    case "receiving":
    case "done": {
      const { offer } = view;
      const textBlob = view.s === "done" && offer.text ? view.blob : undefined;
      const state: DirectState =
        view.s === "offer" || view.s === "save"
          ? "ready"
          : view.s === "receiving"
            ? "active"
            : "done";
      const words = offer.text ? t.secret : t.receive;
      // The heading stays the same from the offer to done: the file's box and the bottom bar show
      // the status. Focus still moves to it on each step, so a screen reader hears the status too.
      const status =
        view.s === "receiving" ? words.receivingTitle : view.s === "done" ? words.doneTitle : "";
      // "Works once, while the sender stays connected" holds until the file is in; then it keeps its place, hidden.
      const untilDone = view.s === "done" ? "invisible" : "";
      // Every request's offer shows the total size and lists its form (decision 0114 point 4); a
      // one-field form's label is the heading already, so only a longer form lists them. Once done,
      // a streamed answer names its file as a send does (undefined), and a bundle in memory or a
      // sent bundle of several items lists its items (false).
      let requestHead: ComponentChildren;
      if (request && view.s !== "done") {
        requestHead = (
          <>
            {request.fields.length > 1 && (
              <ul class="m-0 flex list-none flex-col gap-2 p-0">
                {request.fields.map((f, i) => (
                  <li key={i} class="wrap-anywhere">
                    <span class="text-muted-foreground">{t.request.form.kinds[f.kind]}:</span>{" "}
                    {f.label}
                  </li>
                ))}
              </ul>
            )}
            <p class="m-0 text-muted-foreground">{formatBytes(offer.size, lang)}</p>
          </>
        );
      } else if ((request && memory) || (view.s === "done" && view.items)) {
        requestHead = false;
      }
      body = (
        <>
          {/* The sender's typed name stays at the top on every step, as the send page's step label
              does, and says on every step that nobody checked it: anyone with the link's page can
              type any name. Kept, hidden, without a name, so the page is the same shape for every
              sender. */}
          <p class={`${fromLabel} ${offer.from ? "" : "invisible"}`}>
            <span>{t.receive.from(offer.from || t.common.sender)}</span>
            <span aria-hidden="true"> · </span>
            <span>{t.receive.notVerified}</span>
          </p>
          {/* A request's offer is headed with the requester's own label for it (decision 0107). */}
          <Heading class={headingClass}>
            {(request && singleField(request.fields)?.label) ??
              (memory ? t.receive.bundle.title : t.receive.sent.title)}
            {status && <span class="sr-only">: {status}</span>}
          </Heading>
          {textBlob ? (
            holdFile ? (
              <p class="m-0 text-muted-foreground">{t.receive.held}</p>
            ) : (
              <>
                <ShownText
                  blob={textBlob}
                  // RECEIPT already went out, so the link is spent: no Try again.
                  onUnreadable={() => setView({ s: "refused", problem: "save", text: true })}
                />
                <p class={caption}>{t.secret.notSaved}</p>
              </>
            )
          ) : (
            <>
              <FileBox offer={offer} bare={request !== undefined} head={requestHead}>
                {view.s === "offer" && (
                  <div class="flex flex-col gap-3">
                    <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <Button
                        type="button"
                        size="lg"
                        className="w-full sm:w-auto"
                        onClick={onReceive}
                        disabled={holdFile}
                      >
                        <Icon name="download" class="size-4" /> {t.receive.bundle.receive}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="lg"
                        className="w-full sm:w-auto"
                        onClick={onDecline}
                        disabled={picking}
                      >
                        {t.receive.decline}
                      </Button>
                    </div>
                    {offer.size > BLOB_WARN_BYTES && (memory || !canPickSaveFile()) && (
                      <p class="m-0 text-muted-foreground">
                        {memory ? t.receive.bundle.memoryWarning : t.receive.memoryWarning}
                      </p>
                    )}
                  </div>
                )}
                {view.s === "save" && (
                  <div class="flex flex-col gap-3">
                    <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <Button
                        type="button"
                        size="lg"
                        className="h-auto min-h-9 w-full py-1.5 whitespace-normal wrap-anywhere sm:w-auto"
                        onClick={onSave}
                        disabled={picking}
                      >
                        <Icon name="download" class="size-4" />{" "}
                        {view.folder
                          ? t.receive.sent.chooseFolder
                          : t.receive.sent.save(view.file ?? offer.name)}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="lg"
                        className="w-full sm:w-auto"
                        onClick={onStop}
                        disabled={picking}
                      >
                        {t.receive.sent.stop}
                      </Button>
                    </div>
                    <p class="m-0 text-muted-foreground">
                      {view.folder ? t.receive.sent.folderBody : t.receive.sent.saveBody}
                    </p>
                  </div>
                )}
                {view.s === "receiving" && offer.text && (
                  <p class="m-0 text-muted-foreground">{t.secret.receivingTitle}</p>
                )}
                {view.s === "receiving" && !offer.text && (
                  <div class="flex flex-col gap-1.5">
                    <progress
                      class={progressBar}
                      aria-label={t.receive.progressLabel}
                      max={Math.max(offer.size, 1)}
                      value={offer.size === 0 ? 0 : view.bytes}
                    />
                    <div class="flex flex-wrap justify-between gap-x-4 text-[0.85rem] text-muted-foreground tabular-nums">
                      <span>{formatProgress(view.bytes, offer.size, lang)}</span>
                      {view.left !== undefined && <span>{formatTimeLeft(view.left, lang)}</span>}
                    </div>
                  </div>
                )}
                {view.s === "done" && view.items && (
                  <div class="flex flex-col gap-4">
                    <p class="m-0 flex items-start gap-2 font-medium">
                      <Icon name="check" class={`mt-0.5 size-5 flex-none ${doneColor}`} />
                      {offer.bundle ? t.receive.sent.verified : t.receive.bundle.verified}
                    </p>
                    {view.items.map((item, i) => (
                      <section key={i} class="flex flex-col gap-2 border-t border-border pt-4">
                        {item.label && (
                          <h3 class="m-0 text-base font-semibold wrap-anywhere">{item.label}</h3>
                        )}
                        {item.kind !== "file" && item.blob && holdFile ? (
                          <p class="m-0 text-muted-foreground">{t.receive.held}</p>
                        ) : item.kind !== "file" && item.blob ? (
                          <ShownText
                            blob={item.blob}
                            {...(item.label && { label: item.label })}
                            onUnreadable={() => setView({ s: "refused", problem: "save" })}
                          />
                        ) : (
                          <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                            <p class="m-0 flex min-w-0 flex-wrap gap-x-1.5">
                              <span class="wrap-anywhere">{item.name}</span>
                              <span aria-hidden="true">·</span>
                              <span class="text-muted-foreground">
                                {formatBytes(item.size, lang)}
                              </span>
                            </p>
                            {item.blob && holdFile ? (
                              <Button type="button" variant="outline" disabled>
                                {t.receive.download}
                              </Button>
                            ) : item.blob ? (
                              <SaveLink
                                blob={item.blob}
                                name={item.name}
                                label={t.receive.download}
                                auto={false}
                                onSave={() =>
                                  setView((v) =>
                                    v.s === "done" && v.items
                                      ? {
                                          ...v,
                                          items: v.items.map((it, j) =>
                                            j === i ? { ...it, saved: true } : it,
                                          ),
                                        }
                                      : v,
                                  )
                                }
                              />
                            ) : (
                              <p class="m-0 text-muted-foreground">
                                {view.folder
                                  ? t.receive.sent.savedInFolder
                                  : t.receive.savedWhereChosen}
                              </p>
                            )}
                          </div>
                        )}
                      </section>
                    ))}
                  </div>
                )}
                {view.s === "done" && !view.items && (
                  <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p class="m-0 flex items-start gap-2 font-medium">
                        <Icon name="check" class={`mt-0.5 size-5 flex-none ${doneColor}`} />
                        {t.receive.verified}
                      </p>
                      <p class="mt-1 mb-0 pl-7 text-muted-foreground">
                        {view.blob ? t.receive.autoDownload : t.receive.savedWhereChosen}
                      </p>
                    </div>
                    {view.blob &&
                      (holdFile ? (
                        <Button type="button" variant="outline" disabled>
                          {t.receive.saveFile}
                        </Button>
                      ) : (
                        <SaveLink blob={view.blob} name={offer.name} label={t.receive.saveFile} />
                      ))}
                  </div>
                )}
              </FileBox>
              {!request && <p class={`-mt-2 ${caption} ${untilDone}`}>{t.receive.onceNotice}</p>}
            </>
          )}
          {request ? (
            path && <PathLine path={path} />
          ) : (
            <Trust>
              <Direct
                from={offer.from || t.common.sender}
                to={t.common.you}
                state={state}
                via={path === "relay" ? t.connection.relay.place : undefined}
              />
              <p class={caption}>
                {view.s === "offer" || view.s === "save"
                  ? t.receive.offerCaption(offer.from)
                  : view.s === "receiving"
                    ? t.receive.receivingCaption
                    : t.receive.doneCaption}
              </p>
              <Encryption
                emailed={emailed}
                sha256={view.s === "done" && !offer.text ? view.sha256 : undefined}
              />
              {path && <PathLine path={path} />}
            </Trust>
          )}
        </>
      );
      break;
    }
    case "declined":
      body = (
        <>
          <Heading class={headingClass}>
            {view.bundle ? t.receive.sent.declinedTitle : t.receive.declinedTitle}
          </Heading>
          <p class={lede}>{t.receive.declinedBody}</p>
          <Button type="button" size="lg" variant="outline" onClick={startAgain}>
            {view.bundle ? t.receive.sent.showAgain : t.receive.showAgain}
          </Button>
        </>
      );
      break;
    case "failed": {
      const problem = problemFor(view);
      body = (
        <>
          <Problem {...problem} heading={Heading} />
          {/* A retry in the same browser fails the same way: the page finds the browser can't connect before it joins, every time. */}
          {view.problem === "taken"
            ? waitAgain
            : view.problem !== "browser" && (
                <Button type="button" size="lg" onClick={startAgain}>
                  {t.receive.tryAgain}
                </Button>
              )}
          {problem.detail && (
            <p class={`mt-8 ${caption}`}>
              {t.receive.whatHappened}: {problem.detail}
            </p>
          )}
        </>
      );
      break;
    }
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
      <ReceiveBar
        view={view}
        traces={traces}
        visible={shown}
        notifyId={notifyId}
        canAskToNotify={canAskToNotify}
        notifyAnswer={notifyAnswer}
        onNotify={async () => {
          const answer = await askToNotify();
          if (answer !== "default") {
            setCanAskToNotify(false);
            setNotifyAnswer(answer === "granted" ? "on" : "blocked");
          }
        }}
      />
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
  notifyId,
  canAskToNotify,
  notifyAnswer,
  onNotify,
}: {
  view: View;
  traces: Log;
  visible: boolean;
  notifyId: string;
  canAskToNotify: boolean;
  notifyAnswer: "on" | "blocked" | undefined;
  onNotify(): void;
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
    <div
      data-bottom-bar
      data-page-bar
      // White on emerald-700 is 5.5:1.
      class={`fixed inset-x-0 bottom-0 z-40 overflow-hidden bg-background/80 px-4 py-1.5 backdrop-blur-xl transition-colors duration-700 motion-reduce:transition-none ${done ? "text-white" : ""}`}
    >
      {/* The green that takes the bar once the file or secret has arrived, as on the send page. */}
      <div
        class={`absolute inset-x-0 top-0 h-[170%] bg-linear-to-b from-emerald-700 from-60% to-transparent transition-transform duration-700 ease-out motion-reduce:transition-none ${done ? "translate-y-0" : "-translate-y-full"}`}
        aria-hidden="true"
      />
      {/* The bar's top edge: a track that fills while the file arrives and stays full once done. */}
      <div class="absolute inset-x-0 top-0 h-1 bg-border" aria-hidden="true">
        {progress > 0 && (
          <div
            class={`h-full transition-[width,background-color] motion-reduce:transition-none ${done ? "bg-emerald-400" : "bg-emerald-600"}`}
            style={{ width: `${progress * 100}%` }}
          />
        )}
      </div>
      {/* The row with the text and Notify me is centred with the page's column, at most as wide;
          the Traces button is at the bar's right edge. On a phone the row takes what the button
          leaves. */}
      <div class="relative grid grid-cols-[1fr_minmax(0,36rem)_1fr] items-center">
        <div
          data-bar-row
          class="col-start-2 flex min-h-[3.95rem] min-w-0 items-center gap-2 sm:gap-3"
        >
          {/* The step's heading says the same, so this is no live region. */}
          <p class="m-0 flex min-w-0 flex-1 items-center gap-3 text-[0.9rem] leading-snug font-medium hyphens-auto wrap-anywhere">
            {done ? (
              <Icon name="check" class="size-4 flex-none" />
            ) : (
              <span class="flex size-4 flex-none items-center justify-center" aria-hidden="true">
                <span
                  class={
                    waiting
                      ? "size-2 animate-pulse rounded-full bg-primary motion-reduce:animate-none"
                      : "size-2 rounded-full bg-muted-foreground"
                  }
                />
              </span>
            )}
            <span>
              <span class="block">{main}</span>
              {sub && (
                <span class={`block font-normal ${done ? "" : "text-muted-foreground"}`}>
                  {sub}
                </span>
              )}
            </span>
          </p>
          {/* Notify me and the browser's answer share one grid cell, the hidden one keeping its
            space, so the bar's text doesn't move as they swap. */}
          {(canAskToNotify || notifyAnswer) && (
            <div class="grid flex-none items-center justify-items-end">
              <Button
                id={`${notifyId}-me`}
                type="button"
                variant="outline"
                size="sm"
                // A bell alone on a phone, the bell and the words from sm up, as on the send page.
                className={`col-start-1 row-start-1 size-9 px-0 sm:h-7 sm:w-auto sm:px-2.5 ${waiting && canAskToNotify ? "" : "invisible"}`}
                title={t.send.notifyMe}
                onClick={onNotify}
              >
                <Icon name="bell" class="size-4" />
                <span class="sr-only sm:not-sr-only">{t.send.notifyMe}</span>
              </Button>
              {notifyAnswer && (
                // Takes the focus the button held, and tells the recipient what the browser answered.
                <p
                  id={`${notifyId}-answer`}
                  tabIndex={-1}
                  role="status"
                  class={`col-start-1 row-start-1 m-0 w-max max-w-28 text-right text-[0.8rem] leading-tight ${canAskToNotify || done ? "invisible" : ""} text-muted-foreground`}
                >
                  {notifyAnswer === "on" ? t.send.notifyOn : t.send.notifyBlocked}
                </p>
              )}
            </div>
          )}
        </div>
        <div class="col-start-3 flex justify-end pl-2 sm:pl-3">
          {/* The file's name never shows in the traces; its size and type are on the page already. */}
          <TraceDrawer onGreen={done} visible={visible} traces={traces} facts={[]} />
        </div>
      </div>
    </div>
  );
}

/** Moves focus to the step's heading, an h1 or on a request an h2, under `root` so a screen reader announces it. */
function focusHeading(root: HTMLElement | null, level: "h1" | "h2", userStep = false): void {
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

/** A received text, as plain text outside any form field so session restore has none of it to save, with a button that copies it. */
function ShownText({
  blob,
  label,
  onUnreadable,
}: {
  blob: Blob;
  /** The box's name, the secret's by default. */
  label?: string;
  onUnreadable(): void;
}) {
  const { t } = useI18n();
  const [text, setText] = useState<string | undefined>(undefined);
  const { note, copy } = useCopyNote();

  useEffect(() => {
    void decodeText(blob).then(setText, onUnreadable);
  }, [blob]);

  return (
    <div class="my-4 flex flex-col gap-3">
      <section
        class="max-h-[66dvh] overflow-y-auto rounded-lg border border-input px-2.5 py-2 text-base transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm dark:bg-input/30"
        aria-label={label ?? t.secret.textLabel}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the box scrolls, so keyboard users must reach it.
        tabIndex={0}
        translate={false}
        // Select-all would take the whole page, which is not a form field: keep it to the text.
        // The phone menu's Select All still takes the page: only user-select: all would stop
        // it, and that removes partial selection, while the Copy button already copies it all.
        onKeyDown={(e) => {
          // Shift or Alt with A is another shortcut, such as tab search; toLowerCase keeps Caps Lock working.
          const ctrlOrCmdOnly = (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey;
          // A Cyrillic or Greek layout gives another key for the A key, which browsers still take
          // as select-all. A Latin letter there is its own shortcut, such as Ctrl+Q on AZERTY.
          const isA = e.key.toLowerCase() === "a" || (e.code === "KeyA" && !/^[a-z]$/i.test(e.key));
          if (ctrlOrCmdOnly && isA) {
            e.preventDefault();
            getSelection()?.selectAllChildren(e.currentTarget);
          }
        }}
      >
        <pre class="whitespace-pre-wrap wrap-anywhere">{text}</pre>
      </section>
      <div class="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          onClick={() => text !== undefined && copy(text)}
          disabled={text === undefined}
        >
          <SwapLabel
            idle={t.secret.copy}
            active={t.secret.copyNote.copied}
            on={note === "copied"}
          />
        </Button>
        <span
          class={`text-[0.85rem] text-muted-foreground ${note === "copied" ? "sr-only" : ""}`}
          role="status"
        >
          {note && t.secret.copyNote[note]}
        </span>
      </div>
    </div>
  );
}

/** Starts the download once by itself unless `auto` is false, and stays as a button in case the browser blocked that. */
export function SaveLink({
  blob,
  name,
  label,
  auto = true,
  onSave,
}: {
  blob: Blob;
  name: string;
  label: string;
  auto?: boolean;
  /** The button was pressed. */
  onSave?: () => void;
}) {
  const url = useMemo(() => URL.createObjectURL(blob), [blob]);
  const anchor = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (auto) {
      anchor.current?.click();
    }
  }, [url]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    // cn drops the base `border-transparent`, which would otherwise hide the outline's border.
    <a
      ref={anchor}
      class={cn(buttonVariants({ variant: "outline" }))}
      href={url}
      download={name}
      onClick={onSave}
    >
      {label}
    </a>
  );
}
