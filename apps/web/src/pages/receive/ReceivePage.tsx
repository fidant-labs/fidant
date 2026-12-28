// The recipient page: open a link, see what is offered, accept it, and save
// the file, or show the text, once its checksum is verified. Each attempt
// (the socket, the gate, the join, resume, refusals, the sender's key, the
// peer, the relay, receiveFile and the part a lost connection kept) runs in
// @fidant/transfer/receiver-controller (decision 0147), which asks the page
// for its pickers, sinks and views through the hooks `receive` returns; the
// page shows every step, which ConnectSteps.tsx, FileSteps.tsx and
// EndSteps.tsx draw. The rules of an attempt are in receiver-controller.ts's header.
//
// The secret stays in this tab (it is never stripped from the address bar in
// this demo). The file name and size, or the text, are shown, never logged or
// sent anywhere.

import { isLinkId } from "@fidant/protocol";
import {
  answersChoices,
  type BundleEntry,
  isBundle,
  MAX_ITEMS,
  readBundle,
} from "@fidant/transfer/bundle";
import { BundleSink } from "@fidant/transfer/bundle-sink";
import { type Field, singleField } from "@fidant/transfer/form";
import { parseRecipientLocation } from "@fidant/transfer/link";
import { type OpenPath, recipientCertificate, webRtcAvailable } from "@fidant/transfer/peer";
import type { Arrived, FileOffer, Sink } from "@fidant/transfer/receive-file";
import { takesOffer } from "@fidant/transfer/receive-guards";
import {
  ALL_CAPABILITIES,
  createReceiverController,
  type ReceiverAttempt,
  type ReceiverController,
  type ReceiverEnd,
  type ReceiverHooks,
} from "@fidant/transfer/receiver-controller";
import type { NumberCheck } from "@fidant/transfer/request-pin";
import type { RecipientStatus } from "@fidant/transfer/sender-state";
import { decodeText, isTextOffer } from "@fidant/transfer/text-secret";
import { Fragment, type VNode } from "preact";
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { LinkSteps } from "../../components/LinkSteps.tsx";
import { Page } from "../../components/layout.tsx";
import { useNotifyMe } from "../../components/NotifyMe.tsx";
import { PageBar } from "../../components/PageBar.tsx";
import { Problem } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import type { TransferStatus } from "../../lib/favicon.ts";
import { displayName, etaTracker, share, toHex } from "../../lib/format.ts";
import { notify } from "../../lib/notify.ts";
import { peerLostProblem, refusedProblem } from "../../lib/receive-problem.ts";
import type { RequestReport } from "../../lib/request-activity.ts";
import { readSession, writeSession } from "../../lib/session.ts";
import { defaultSignalingUrl, namedRelayUrls } from "../../lib/signaling-list.ts";
import {
  BlobSink,
  createFolderSinks,
  createSink,
  filesGoTo,
  isPickerCancel,
  isPickerLapsed,
  savedAs,
} from "../../lib/sink.ts";
import { useTraceLog } from "../../lib/trace-log.ts";
import { useLeaveWarning } from "../../lib/use-leave-warning.ts";
import { keepScreenOn } from "../../lib/wake-lock.ts";
import { CheckStep, ConnectingStep, VerifyStep } from "./ConnectSteps.tsx";
import { DeclinedStep, FailedStep, RefusedStep } from "./EndSteps.tsx";
import { DoneStep, OfferStep, ReceivingStep, SaveStep } from "./FileSteps.tsx";
import {
  barOf,
  canStillSave,
  type DoneItem,
  doneTitle,
  type HeadingTag,
  holdsBack,
  type LinkPage,
  losesOnLeave,
  type Offer,
  secretsAlone,
  unsavedFiles,
  type View,
} from "./view.ts";

/**
 * What the page keeps for one of the controller's attempts while receiveFile runs, in a map keyed
 * by the attempt, so the page writes nothing of its own onto the controller's object.
 */
type Own = {
  /** Set once the offer turned out to be a text, so later problems use text wording. */
  text?: boolean;
  /** Set while a sent bundle's item is unknown, so later problems use neutral wording (decision 0111). */
  bundle?: boolean | undefined;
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
 * owns the request and the fingerprint field. Without it, the page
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

/** A one-to-one request's receiver controller holds the pin on its sender's key (decision 0107). */
type OneToOneRequest = {
  /**
   * Called with each pairing's sender key once the pin took it, for the fingerprint check, and
   * with undefined once the pin is cleared: Wait for a new sender, or an answer that doesn't match the form.
   */
  onSenderKey(key: string | undefined): void;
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
  /** Each sender key's latest listed answer, for all the card's receive pages, so one sent again isn't listed twice (decision 0235). */
  listed: Map<string, string>;
  /**
   * Called with the submission once RECEIPT went out, even if the page stopped meanwhile, since
   * its sender heard "delivered".
   */
  onSubmission(submission: Submission): void;
  /** Called once the sender's key holds: the card parks another page for the next sender. */
  onPaired(): void;
  /** Called when the page's pairing ended, its submission taken or not, and how: the card drops the page. */
  onEnded(end: ReceiverEnd): void;
  /**
   * Called instead of `onEnded` when the page ended with a problem that endsGroup says every later
   * pairing would meet: the card parks no more pages and keeps this one, showing its problem.
   */
  onFailed(): void;
};

/**
 * A group request's submission: the sender's typed name, unverified, and each item under its
 * field's label, a text decoded, a file in memory with its untrusted name (decision 0116).
 * `saved`: its Download was pressed.
 */
export type Submission = {
  from: string;
  items: (
    | { label: string; text: string }
    | { label: string; name: string; size: number; blob: Blob; saved?: true }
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
  check,
  pin,
  matched = false,
  onReport,
  onBar,
}: {
  /** Told "active" while a file or text is offered or arriving, which leaving the tab would lose, "unsaved" once it has arrived but a file is left to download, and "done" after that. */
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
  /** A Safety-number link's check, which says whether a held answer can still be released. */
  check?: NumberCheck | undefined;
  /** A one-to-one request's sender key whose safety number the requester answered, which pins it (decision 0120). */
  pin?: string | undefined;
  /** The requester's answer was that the number matches. */
  matched?: boolean;
  /** Told what happens on a request, until it unmounts, for its card's activity log. The first render's is kept. */
  onReport?: (report: RequestReport) => void;
  /** Told what this page adds to the request page's one bottom bar, and undefined once it goes. Without it, the page draws its own. */
  onBar?: (page: LinkPage | undefined) => void;
}) {
  const { t } = useI18n();
  // On a request, the Request a file page's title is the page's h1, so each step's heading is an h2 under it.
  // It sits in the request's card (FID-775), so Heading gives it the look of one of the card's lines.
  const Heading: HeadingTag = request ? "h2" : "h1";
  const group = request?.onSubmission !== undefined;
  // Every request answer is a bundle (decision 0114). A group's is held in memory and checked by
  // readBundle before RECEIPT (decision 0109); a one-to-one request's streams after the page's
  // first take (its own under the cap, or Receive), as a sent bundle does (decision 0174).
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
        ? canStillSave(view, check)
          ? "unsaved"
          : "done"
        : "idle";
  useEffect(() => {
    onStatus(status);
    return () => onStatus("idle");
  }, [onStatus, status]);
  useLeaveWarning(!preview && losesOnLeave(view, request !== undefined, check));
  const [picking, setPicking] = useState(false);
  // Only in page memory, and on the page rather than the attempt: Try again keeps it, with a marker line.
  const { traces, trace, onMessage } = useTraceLog("recipient");
  useEffect(() => onBar?.({ view, traces, held: holdFile }), [view, traces, holdFile]);
  useEffect(() => () => onBar?.(undefined), []);
  const [route, setRoute] = useState<{ path: OpenPath | undefined; straight: boolean }>();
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
  // A sent bundle's lone item, once its list arrived, so a resumed attempt shows it instead of the bundle.
  const itemRef = useRef<Offer | undefined>(undefined);
  // A sent bundle of several items, or one taken unasked into memory (`memory`): its sink, and once
  // its list arrived, the list and where the files went. `savedAs`: each item's, for a lone file too.
  const sentRef = useRef<
    | {
        sink: BundleSink;
        entries?: BundleEntry[];
        folder?: true;
        memory?: true;
        savedAs?: (string | undefined)[];
      }
    | undefined
  >(undefined);
  // The latest holdFile, for an offer that arrives between renders.
  const holdRef = useRef(holdFile);
  holdRef.current = holdFile;

  // Every attempt starts here. The controller ends the one before.
  const start = () => {
    const controller = controllerRef.current;
    if (!controller || preview) {
      return;
    }
    // Before any socket opens: a browser without WebRTC never joins, so the sender's card stays
    // waiting and no attempt at the safety number is used up.
    if (!webRtcAvailable()) {
      setPicking(false);
      setRoute(undefined);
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
        // A received end's view, with what arrived, is set by `received` or `arrived` before the attempt ends so.
        return own(attempt).result ?? { s: "declined" };
      case "stopped":
        return { s: "failed", problem: "stopped" };
      case "failed":
        return end.reason === "outdated"
          ? { s: "refused", problem: request ? "requestOutdated" : "outdated" }
          : end.reason === "peer-outdated"
            ? { s: "refused", problem: oneToOne ? "requestSenderOutdated" : "senderOutdated" }
            : end.reason === "too-slow"
              ? // Never reaches the page: only a paired group arms the offer limit, and its card ends it.
                { s: "failed", problem: peerLostProblem(attempt) }
              : // A group's offer over its cap can't answer its form either.
                { s: "failed", problem: end.reason === "too-big" ? "mismatch" : end.reason };
      case "error":
        switch (end.problem) {
          case "lost":
            return { s: "failed", problem: peerLostProblem(attempt) };
          case "certificate":
            return { s: "failed", problem: "connect" };
          case "differs":
            return { s: "failed", problem: "differed" };
          case "no-number":
            return { s: "failed", problem: "noNumber" };
          case "left":
            // A one-to-one request's link is this page's own, so there is no new one to ask the sender for.
            return oneToOne
              ? { s: "refused", problem: "senderLeft" }
              : {
                  s: "failed",
                  problem: attempt.receiving || attempt.resuming ? "offlineReceiving" : "offline",
                };
          case "unbound":
            return { s: "refused", problem: "unbound" };
          case "old-server":
            return { s: "refused", problem: "oldServer" };
          case "bad-key":
            return { s: "failed", problem: "badSender" };
          case "check":
            // Unreachable: the page always passes confirm.
            return { s: "failed", problem: "connect" };
          case "unknown":
          case "used":
          case "busy":
            return refusedProblem(end.problem, controllerRef.current?.keeping === true);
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
              ? {
                  linkId,
                  keys: request.keys,
                  fields: request.fields,
                  from: request.from,
                  group: request,
                }
              : request,
          }
        : { link: from }),
      signalingUrl: defaultSignalingUrl(),
      relayUrls: namedRelayUrls(),
      onMessage,
      certificate: recipientCertificate,
      session: {
        // Whether the sender granted our relay for this link earlier in this tab. With storage
        // blocked, the grant lasts only until a reload, as before FID-719.
        granted: () => readSession(`grant:${linkId}`) === "1",
        keepGrant: () => writeSession(`grant:${linkId}`, "1"),
        // This tab's token for an emailed link. With storage blocked, this attempt still joins,
        // and a reload asks for a new code.
        token: () => {
          const token = readSession(`token:${linkId}`);
          return isLinkId(token) ? token : undefined;
        },
        keepToken: (token) => writeSession(`token:${linkId}`, token),
      },
      capabilities: ALL_CAPABILITIES,
      onEvent(event) {
        onReport?.(event);
        switch (event.type) {
          case "waiting":
          case "connecting":
            setPicking(false);
            setRoute(undefined);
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
            trace({ t: "path", path: event.path, link: linkId });
            break;
          case "route":
            setRoute(event);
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
      receive,
      onEnd(end, attempt) {
        onReport?.({ type: "over", end });
        const next = viewOf(end, attempt);
        const state = own(attempt);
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

  // The data channel opened: the controller runs receiveFile, and these show and store what it hands over.
  const receive = (
    attempt: ReceiverAttempt,
    _senderKey: string | undefined,
    path: Promise<OpenPath | undefined>,
  ): ReceiverHooks => {
    onReport?.({ type: "connected", path });
    const current = () => attempt.current();
    const state = own(attempt);
    state.stop = () => attempt.end({ type: "stopped" });
    let offered: Offer | undefined;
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
        // A group's bundle is read once it has arrived (decision 0109).
        ...(!group && isBundle(received) && { bundle: true }),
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
        const item = one ? offerOf({ ...entry, from: offered?.from ?? "" }) : (offered as Offer);
        if (one) {
          itemRef.current = item;
          shift = bundleSize - entry.size;
        }
        // An answer taken unasked never opens a picker, and lists its items (decision 0121).
        const unasked = sentRef.current?.memory === true;
        const to = filesGoTo(files.length, unasked);
        const folder = to === "folder";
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
          const sinks = entries.map((e) => (!isTextOffer(e) && picked[next++]) || new BlobSink());
          if (sentRef.current) {
            sentRef.current.savedAs = entries.map((e, i) => savedAs(sinks[i] as Sink, e.name));
          }
          resolve(sinks);
        };
        const file = files[0];
        if (!file || to === "memory") {
          settle([]);
          return;
        }
        const ask = () => {
          state.save = pick;
          setView({
            s: "save",
            offer: item,
            ...(folder ? { folder: true } : !one && { file: file.name }),
          });
        };
        const pick = () => {
          // The number was said to differ since Receive (decision 0245).
          if (holdRef.current) {
            ask();
            return;
          }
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
                ask();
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
      timeLeft = etaTracker(offer.size);
      onReport?.({ type: "receiving" });
      setView({ s: "receiving", offer, bytes });
    };
    /** The view of what arrived, for the end that follows. */
    const show = (result: Arrived, untold?: true) => {
      if (!offered) {
        return;
      }
      const sha256 = toHex(result.sha256);
      const sent = offered.bundle || sentRef.current?.memory ? sentRef.current : undefined;
      const listed = sent?.entries?.map((entry, i): DoneItem => {
        const blob = sent.sink.blobs[i];
        const { name, type, size } = entry;
        const kind = isTextOffer(entry) ? "text" : "file";
        // A one-field form's label is the card's heading already.
        const label = (request && !singleField(request.fields) && request.fields[i]?.label) || "";
        const saved = sent.savedAs?.[i];
        return { label, kind, name, type, size, savedAs: saved, ...(blob && { blob }) };
      });
      state.result = {
        s: "done",
        offer: offered,
        blob: result.blob,
        sha256,
        ...(listed ? { items: listed } : { savedAs: sentRef.current?.savedAs?.[0] }),
        ...(sent?.folder && { folder: true }),
        ...(untold && { untold }),
      };
    };
    return {
      confirm: (number) =>
        new Promise<boolean>((resolve) => {
          state.confirm = resolve;
          if (current()) {
            setView({ s: "check", number });
          }
        }),
      // Checked before RECEIPT, so a group's sender never hears "delivered" for a submission the page
      // refuses or couldn't list. A one-to-one answer's BundleSink checks it (decision 0174).
      ...(group && {
        check: async (blob: Blob) => {
          const items = await readBundle(blob, request.fields);
          if (
            !items ||
            !(await answersChoices(
              request.fields,
              items.map((item) => item.blob),
            ))
          ) {
            return false;
          }
          submitted = await Promise.all(
            items.map(async ({ label, kind, name, size, blob: item }) =>
              kind === "file"
                ? { label, name, size, blob: item }
                : { label, text: await decodeText(item) },
            ),
          );
          return true;
        },
      }),
      // Only while the attempt is current, and on a group's link only under its cap.
      offer(received) {
        itemRef.current = undefined;
        sentRef.current = undefined;
        return new Promise((resolve) => {
          // A group's submission arrives without a click (decisions 0108 point 2 and 0116).
          if (group) {
            startReceiving(offerOf(received), 0);
            resolve(new BlobSink());
            return;
          }
          const offer = offerOf(received);
          state.decide = (sink) => {
            state.decide = undefined;
            if (sink) {
              startReceiving(offer, 0);
            }
            resolve(sink);
          };
          // A one-to-one answer under the cap is taken without a click, once neither a typed
          // fingerprint nor a safety number holds it (decisions 0120, 0121 and 0245).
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
        const offer = offerOf(received);
        const item = offer.bundle && itemRef.current;
        if (item) {
          offered = item;
          state.bundle = undefined;
        }
        startReceiving(item || offer, Math.max(0, bytes - shift));
      },
      onProgress(bytes) {
        keepScreenOn();
        const shown = Math.max(0, bytes - shift);
        const left = timeLeft?.(performance.now(), shown);
        setView((v) => (v.s === "receiving" ? { ...v, bytes: shown, left } : v));
      },
      received(result) {
        onReport?.({ type: "received" });
        if (offered && submitted && request?.onSubmission) {
          // RECEIPT went out, so its sender heard "delivered": it counts even if the page
          // stopped or the peer dropped meanwhile.
          request.onSubmission({ from: offered.from, items: submitted });
          state.result = { s: "done", offer: offered, blob: undefined, sha256: "" };
        } else {
          show(result);
        }
      },
      repeated() {
        onReport?.({ type: "received" });
      },
      arrived(result) {
        onReport?.({ type: "received" });
        show(result, true);
      },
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
      onReport?.({ type: "over" });
      // A request's card drops its own (RequestLink), since a group's pages share one grant.
      if (link && !request) {
        writeSession(`grant:${link.linkId}`, undefined);
        writeSession(`token:${link.linkId}`, undefined);
      }
    };
  }, [preview === undefined]);
  // Answering the number pins its sender key, so only Wait for a new sender lets another in (0120).
  useEffect(() => {
    if (pin !== undefined) {
      controllerRef.current?.pin(pin, matched);
    }
  }, [pin, matched]);

  useEffect(() => {
    if (!preview) {
      return;
    }
    setView(preview.view ?? { s: "connecting" });
    setPicking(false);
    setRoute(preview.path && { path: preview.path, straight: preview.path !== "relay" });
  }, [preview]);

  // Each step replaces the button that had focus, so focus moves to the new step's heading.
  const firstView = useRef(true);
  // Set by Wait for a new sender until a reply comes or the wait ends: the heading that takes focus may already say Connecting.
  const [waitsAgain, setWaitsAgain] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  // The next view comes from a button the user pressed here, so it takes focus wherever focus is,
  // such as the request card's fingerprint field outside `root`.
  const userStep = useRef(false);
  useEffect(() => {
    if (view.s !== "connecting") {
      setWaitsAgain(false);
    }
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
    const held = holdsBack({ view, held: holdFile });
    if (view.s === "done") {
      const kinds = request?.fields ?? view.items ?? [{ kind: view.offer.text ? "text" : "file" }];
      const files = kinds.filter((item) => item.kind === "file").length;
      trace({ t: "received", files, secrets: kinds.length - files });
      const unsaved = unsavedFiles(view);
      notify(
        doneTitle(t, view, holdFile),
        held
          ? words.stoppedBody
          : unsaved > 0
            ? words.unsavedBody(unsaved)
            : words.doneBody(secretsAlone(view)),
      );
    } else if (held) {
      notify(t.request.bar.held, words.stoppedBody);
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
   * Accepts the offer. The bundle's list of items decides where each goes (decision 0111 point 1),
   * always memory when the page takes it `unasked` (decision 0121).
   */
  const take = (attempt: ReceiverAttempt, size: number, unasked?: true) => {
    const state = own(attempt);
    if (!state.decide || attempt.ended || attempt.signal.aborted) {
      return;
    }
    const sink = new BundleSink({
      size,
      ...(request ? { fields: request.fields } : { maxItems: MAX_ITEMS }),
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
    // Safari grants the first lock only soon after a tap, and the first bytes can come later.
    keepScreenOn();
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
    setWaitsAgain(true);
    // A new sender never continues another sender's file.
    controllerRef.current?.unpin();
    startAgain();
  };

  // What the four steps around the file share.
  const file = { heading: Heading, fields: request?.fields, group, emailed, ...route };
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
      body = (
        <SaveStep
          {...file}
          view={view}
          holdFile={holdFile}
          picking={picking}
          onSave={onSave}
          onStop={onStop}
        />
      );
      break;
    case "receiving":
      body = <ReceivingStep {...file} view={view} />;
      break;
    case "done":
      body = <DoneStep {...file} view={view} holdFile={holdFile} setView={setView} />;
      break;
    case "declined":
      body = (
        <DeclinedStep
          heading={Heading}
          onShowAgain={startAgain}
          onWaitAgain={request && onWaitAgain}
        />
      );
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
  const linkStatus = view.s === "connecting" && view.waiting ? "waiting" : LINK_STATUS[view.s];
  const content = (
    <>
      {request && (
        <LinkSteps
          status={linkStatus}
          check={false}
          sent={view.s === "receiving" ? share(view.bytes, view.offer.size) : 0}
          stopped={view.s === "declined" ? "opened" : undefined}
          held={holdsBack({ view, held: holdFile })}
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
          {waitsAgain && view.s === "connecting" && t.receive.waiting.title}
          {"offer" in view &&
            t.request.reply[view.s === "save" ? "offer" : view.s](
              view.offer.from || t.common.sender,
            )}
          {view.s === "done" && view.untold && ` ${t.receive.untold}`}
        </p>
      )}
      {!onBar && <ReceiveBar view={view} traces={traces} visible={shown} />}
    </>
  );
  // The request's own page holds this one in its column.
  return request ? content : <Page tall>{content}</Page>;
}

/**
 * The page's bottom bar, like the send page's: what is happening now, Notify me while the
 * recipient waits, and the Traces button. Green once the file or secret has arrived and no file
 * is left to download.
 */
function ReceiveBar({ view, traces, visible }: Omit<LinkPage, "held"> & { visible: boolean }) {
  const { t } = useI18n();
  const notifyMe = useNotifyMe(useId(), true);
  return (
    <PageBar
      {...barOf(t, view)}
      traces={[{ log: traces }]}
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

/** On a request's card, the send card's step bar (FID-775): where each view is on its way to done. */
const LINK_STATUS: Record<View["s"], RecipientStatus> = {
  connecting: "connecting",
  verify: "connecting",
  check: "connecting",
  offer: "offered",
  receiving: "receiving",
  done: "delivered",
  declined: "declined",
  save: "offered",
  refused: "failed",
  failed: "failed",
};
