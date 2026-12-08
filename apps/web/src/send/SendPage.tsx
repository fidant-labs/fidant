// The sender page: add files and a secret (a pasted text that goes as one file), add named
// recipients, share each one's link, and send them to every recipient who opens their link. One
// send holds up to MAX_ITEMS items, at most one of them a secret, all on one link (FID-774).
//
// The sender controller (@fidant/transfer/sender-controller, shared with the CLI)
// hosts the links, answers the server, runs each connection and sends the file or text; the page
// makes it with every capability. The page owns what a person sees and does: the file and its
// hash, the forms, the relay box, the cards, the safety numbers on screen, the notifications and
// ask alerts (ask-alerts.ts), the lost-server banner (shown only after LOST_AFTER_MS without the
// server), the trace log and the dev preview, which runs no controller. On pagehide it closes
// every connection, and, unless the page may come back from the back-forward cache, the socket.
//
// Names, the file or text and link secrets stay in this tab. The server only ever
// gets link IDs, attempt IDs, opaque sealed signals, refusal reasons,
// connection paths and the relay choice, except that an emailed link's one
// `email` message carries its address, its secret and the sender's typed
// name (decision 0012). Recipient names never leave this tab.

import { isAddress, MAX_ADDRESS, MAX_LINKS, parseHandoffFragment } from "@fidant/protocol";
import { bundleSource, MAX_ITEMS } from "@fidant/transfer/bundle";
import { type Field, MAX_FIELDS, sameFields, singleField } from "@fidant/transfer/form";
import {
  fileProblem,
  hasForbiddenCharacters,
  MAX_FROM_LENGTH,
  metaFits,
} from "@fidant/transfer/frames";
import {
  joinRequest,
  parseRequestLink,
  type RequestLink,
  type RequestTarget,
} from "@fidant/transfer/request";
import { type FileSource, hashFile, type SendPayload } from "@fidant/transfer/send-file";
import {
  ALL_CAPABILITIES,
  createSenderController,
  type SenderController,
  type SenderEvent,
} from "@fidant/transfer/sender-controller";
import {
  findRecipient,
  initialSenderState,
  SENDER_OUTDATED,
  type SenderAction,
  type SenderState,
} from "@fidant/transfer/sender-state";
import { connectSignaling } from "@fidant/transfer/signaling-client";
import { MAX_TEXT_BYTES, MAX_TEXT_LENGTH, textFile } from "@fidant/transfer/text-secret";
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "preact/hooks";
import { Alert, AlertDescription } from "#components/ui/alert";
import { Button, buttonVariants } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { useI18n } from "../i18n/I18n.tsx";
import type { Messages } from "../i18n/site-en.ts";
import { nextChannelCard } from "../lib/chat.ts";
import type { TransferStatus } from "../lib/favicon.ts";
import { formatBytes, toHex } from "../lib/format.ts";
import {
  blocksLoopback,
  type HandedFile,
  type LocalHandoffHandle,
  startLocalHandoff,
  takesHandoff,
  unreachable,
} from "../lib/local-file.ts";
import { armSound, askToNotify, beep, notify, notifyPermission } from "../lib/notify.ts";
import type { SendReport } from "../lib/send-lock.ts";
import { defaultSignalingUrl } from "../lib/signaling-list.ts";
import { createTraceLog, fromMessage, recordAt, type TraceEvent } from "../lib/trace-log.ts";
import {
  field,
  formRows,
  glideTo,
  Icon,
  Link,
  lede,
  Page,
  Problem,
  secretBox,
  TraceDrawer,
} from "../ui.tsx";
import { type AskAlerts, askAlerts } from "./ask-alerts.ts";
import { FormFill } from "./FormFill.tsx";
import { type ChatPost, type CheckView, RecipientList } from "./RecipientList.tsx";

type Hash =
  | { status: "none" }
  | { status: "preparing" }
  | { status: "ready"; hex: string }
  | { status: "failed" };

/** What a send sends, ready, with its checksum on the way. */
type Prepared = { file: FileSource; sha256: Promise<Uint8Array>; minChunkBytes?: number };

/** The kinds of link the sender can add, in the toggle's order. BankID joins as a third. */
const LINK_KINDS = ["plain", "check"] as const;
type LinkKind = (typeof LINK_KINDS)[number];

/** What the page's status region says, kept as data so its text follows a language switch. */
type Cue =
  | { kind: "file"; name: string; size: number }
  | { kind: "files"; count: number; size: number }
  | { kind: "links" }
  | null;

// Errors are kept as keys and turned into text in render, so they follow a language switch.
type ErrorOf<K extends "fromError" | "fileError" | "nameError"> = keyof Messages["send"][K] | "";
type RequestError = keyof Messages["send"]["submit"]["error"] | "";

/** Request mode's answer to the form: Submit resolves it, and every attempt awaits it. */
const answer = () => Promise.withResolvers<SendPayload>();

/** How long the server may stay unreachable before the page says so. */
const LOST_AFTER_MS = 10_000;

const fieldError = "m-0 text-destructive";
const hint = "text-[0.9rem] text-muted-foreground";
const stepLabel = "m-0 mb-1 text-[0.85rem] font-medium text-muted-foreground";
/** On the last step shown, and on step 2 until the sender reaches step 3: tall enough to the page's end that a glide always brings its top to its scroll margin. */
const lastStep = "min-h-[calc(100dvh-4rem)]";

/**
 * A state the dev panel (src/dev) puts the page in. While one is set the page connects to nothing,
 * and each new one replaces the page's state in place, so the change shows as it would live.
 */
export type SendPreview = {
  file?: FileSource | undefined;
  /** The text in the box, which shows when set. */
  text?: string;
  hash?: Hash;
  sender?: SenderState;
  checks?: Readonly<Record<string, CheckView>>;
  lostServer?: boolean;
  /** The server sends mail, so the form offers the email choice. */
  mail?: boolean;
  useEmail?: boolean;
  /** The link's verification. Defaults to a safety number when email is chosen or the page has `#chat`, else plain. */
  linkKind?: LinkKind;
  from?: string;
  fileError?: ErrorOf<"fileError">;
  nameError?: ErrorOf<"nameError">;
  fromError?: ErrorOf<"fromError">;
  emailError?: boolean;
  /** The sender clicked Continue, so step 2 shows. Defaults to whether the list has a link. */
  continued?: boolean;
  /** The sender reached step 3. Defaults to whether the list has a link; false keeps step 2's Continue on. */
  atLinks?: boolean;
  /** Request mode only: the form the requester's page sent, none yet when left out. */
  form?: Field[];
  group?: boolean;
  formChanged?: boolean;
  submitted?: boolean;
  broken?: boolean;
};

export function SendPage({
  secret,
  chat,
  post,
  onStatus,
  newSend,
  onNewSend,
  preview,
  shown = true,
  request,
}: {
  /** The address has `#secret` (0110): while nothing is added, the secret box shows and takes focus. */
  secret?: object | undefined;
  /**
   * Request mode, on a request link's own page (/s/<link ID>): that link's path and fragment. The
   * page then hosts it alone as soon as it opens, with no recipients, link kinds or relay box, and
   * shows the form the requester's page sends (decisions 0063, 0105 and 0107).
   */
  request?: string | undefined;
  /** The `#chat` marker the page was opened with (lib/chat.ts), or "". With a marker, the toggle starts on the safety number. */
  chat: string;
  /** Where each card can post its link, while the page holds a valid Slack target. */
  post?: ChatPost | undefined;
  /** False while the page sits hidden: its safety-number dialog stays closed. */
  shown?: boolean;
  /**
   * Told "active" while any recipient is unfinished, the same test that guards closing the tab, and
   * "done" once all have the file or text, each time with the new send the page had cleared up to
   * (lib/send-lock.ts).
   */
  onStatus(report: SendReport): void;
  /**
   * The sender's new sends (App). `count` changes each time the sender starts one: the page then
   * clears itself. `opens` is true while the latest new send's own place shows: the page then
   * takes focus.
   */
  newSend: { count: number; opens: boolean };
  /** "Send a new file or secret": clears the page (App). */
  onNewSend(): void;
  preview?: SendPreview | undefined;
}) {
  const { t, lang } = useI18n();
  const submitting = request !== undefined;
  // Request mode: the form from the requester's page, shown from its first FORM and compared with
  // each later one; whether a later one differed; and whether Submit handed over the answer.
  const [form, setForm] = useState<Field[] | undefined>(undefined);
  const formRef = useRef<Field[] | undefined>(undefined);
  // Whether that form is a group request's (decision 0108): the page then holds its link only
  // from Submit until delivery.
  const groupRef = useRef(false);
  const [group, setGroup] = useState(false);
  const [formChanged, setFormChanged] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const submittedRef = useRef(false);
  // Resolved by Submit; every attempt gets the same answer, built and hashed once, so a drop resumes.
  const answerRef = useRef(answer());
  const asked = form && singleField(form);
  // A form of several fields, filled with FormFill and sent as one bundle (decision 0109).
  const several = form && form.length > 1 && form.length <= MAX_FIELDS ? form : undefined;
  // The secret box shows: the send holds a secret, or will once typed.
  const [secretOpen, setSecretOpen] = useState(!!secret);
  // The send page's files, in the order added. Read through the ref from callbacks.
  const [files, setFiles] = useState<FileSource[]>([]);
  const filesRef = useRef<FileSource[]>([]);
  // The secret box's text, "" while it is closed.
  const secretTextRef = useRef("");
  // The secret's wording only for a secret sent alone.
  const text = submitting ? asked?.kind === "text" : secretOpen && files.length === 0;
  const textRef = useRef(text);
  textRef.current = text;
  // The submit page can be mounted beside the send page, so it prefixes its element IDs.
  const id = (name: string) => `${submitting ? "submit-" : ""}${name}`;
  // Parsed once: the request link this page submits to, or undefined when it is broken.
  const [requestLink] = useState(() =>
    request === undefined ? undefined : parseRequestLink(location.origin + request),
  );
  const [broken, setBroken] = useState(submitting && !requestLink);
  const [file, setFile] = useState<FileSource | undefined>(undefined);
  const [hash, setHash] = useState<Hash>({ status: "none" });
  const [sender, setSender] = useState<SenderState>(initialSenderState);
  const [lostServer, setLostServer] = useState(false);
  // Only in page memory; kept through a new send, which adds a marker line.
  const [traces, addTrace] = useReducer(recordAt, "sender", createTraceLog);
  const trace = (event: TraceEvent) => addTrace({ event, at: Date.now() });
  const [nameError, setNameError] = useState<ErrorOf<"nameError">>("");
  const [requestError, setRequestError] = useState<RequestError>("");
  // Each answered request's key fingerprint, by link ID: shown on its card for the requester to compare.
  const [fingerprints, setFingerprints] = useState<Readonly<Record<string, string>>>({});
  const [mail, setMail] = useState(false);
  // Emailing a link is opt-in: until the sender ticks it, there is no email field.
  const [useEmail, setUseEmail] = useState(false);
  const startKind: LinkKind = chat ? "check" : "plain";
  const forChat = post?.open ? post.channel : undefined;
  const [channelLinks, setChannelLinks] = useState<ReadonlySet<string>>(new Set());
  const [linkKind, setLinkKind] = useState<LinkKind>(startKind);
  // Each open check's number, by link ID: on screen only, gone with its connection.
  const [checks, setChecks] = useState<Readonly<Record<string, CheckView>>>({});
  const [emailError, setEmailError] = useState(false);
  const [fileError, setFileError] = useState<ErrorOf<"fileError">>("");
  // The page waits for the file from the CLI, which may wait for the browser's
  // question about reaching this device (FID-671).
  const [fromCli, setFromCli] = useState(false);
  const [from, setFrom] = useState("");
  const [fromError, setFromError] = useState<ErrorOf<"fromError">>("");
  const [allowRelay, setAllowRelay] = useState(false);
  const [textLength, setTextLength] = useState(0);
  const [canAskToNotify, setCanAskToNotify] = useState(false);
  // Step 2 appears on Continue and stays: its links outlive any later change to step 1.
  const [continued, setContinued] = useState(false);
  // Step 3 waits below the fold, as step 2 does, until the sender continues or scrolls to it.
  const [atLinks, setAtLinks] = useState(false);
  // Where step 3's top was on screen just before step 2 let go of its height.
  const linksTopRef = useRef<number | undefined>(undefined);
  // Screen readers hear it; focus moves on, so nothing else would say what happened.
  const [cue, setCue] = useState<Cue>(null);
  const [notifyAnswer, setNotifyAnswer] = useState<"on" | "blocked" | undefined>(undefined);
  // When the answer replaces the button, it takes the focus the button (or nothing) held.
  useEffect(() => {
    const active = document.activeElement;
    if (
      notifyAnswer &&
      (active === document.body || active === document.getElementById(id("notify-me")))
    ) {
      document.getElementById(id("notify-answer"))?.focus();
    }
  }, [notifyAnswer]);

  // Mutable state used from network callbacks, outside render.
  const senderRef = useRef<SenderState>(initialSenderState);
  // Set when the first recipient is added; the name field stays locked while anyone is on the list.
  const fromRef = useRef("");
  // What a send sends: a bundle of its items to a link, the plain item to a request (0111).
  // `plain`, there only for a send of one item, makes and hashes that item once, when first asked.
  const fileRef = useRef<(Prepared & { plain?: () => Prepared }) | undefined>(undefined);
  const hashAbortRef = useRef<AbortController | undefined>(undefined);
  // None while a dev preview is set: the page then connects to nothing.
  const controllerRef = useRef<SenderController | undefined>(undefined);
  const targetsRef = useRef(new Map<string, Promise<RequestTarget>>());
  // Read when a notification or an alert fires, so a language switch mid-transfer applies to it.
  const tRef = useRef(t);
  tRef.current = t;

  const onCheck = (linkId: string, matches: boolean) => {
    controllerRef.current?.confirm(linkId, matches);
    setChecks((all) => {
      const view = all[linkId];
      return view ? { ...all, [linkId]: { ...view, said: matches } } : all;
    });
  };

  const onAllow = (linkId: string) => {
    controllerRef.current?.allow(linkId);
    // The button is gone with the ask; its card's status line takes the focus it held.
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-status="${linkId}"]`)?.focus(),
    );
  };

  const onLater = (linkId: string, later: boolean) =>
    setChecks((all) => {
      const view = all[linkId];
      return view ? { ...all, [linkId]: { ...view, later } } : all;
    });

  // Runs on mount, and again when a dev preview starts or ends. The cleanup
  // closes the connection when a preview starts. Production never passes a
  // preview. Everything it uses is read through refs.
  useEffect(() => {
    // A broken request link opens no socket: there is nothing to submit to.
    if (preview || broken) {
      return;
    }
    // A request link's address holds the requester's public key and the link ID, as ReceivePage's does.
    if (requestLink) {
      trace({ t: "address-bar", request: true });
      trace({ t: "page-loaded", link: requestLink.linkId });
    }
    let disposed = false;
    let lost: ReturnType<typeof setTimeout> | undefined;

    const onChange = (state: SenderState, action: SenderAction, previous: SenderState) => {
      if (state === previous) {
        return;
      }
      // Every way a link comes or goes: add, remove, a new send, an email refusal replacing it.
      const before = previous.recipients.map((r) => r.linkId);
      const after = state.recipients.map((r) => r.linkId);
      for (const link of before.filter((id) => !after.includes(id))) {
        trace({ t: "link-removed", link });
      }
      for (const link of after.filter((id) => !before.includes(id))) {
        trace({ t: "link-added", link });
      }
      senderRef.current = state;
      setSender(state);
      // Only fixed text and counts: the system keeps a notification outside the page.
      if (action.type === "receipt" && action.match) {
        trace({ t: "delivered", secret: textRef.current });
        const { recipients } = state;
        const done = recipients.filter((r) => r.status === "delivered").length;
        const all = done === recipients.length;
        // A group's page lets go of the link once delivered, so a late join isn't refused `used`
        // by it (0108 point 5). Its card stays delivered.
        if (submitting && groupRef.current) {
          void controllerRef.current?.close();
        }
        const { send, secret } = tRef.current;
        const words = textRef.current ? secret : send;
        notify(
          all ? send.doneTitle : send.delivered,
          all ? `${words.allDone}. ${send.closeTab}.` : words.summary(done, recipients.length),
        );
      }
    };

    const onEvent = (event: SenderEvent) => {
      switch (event.type) {
        case "socket-open":
          // Before the `resume` and `host` that follow, which the log reads against this socket.
          trace({ t: "socket-open" });
          clearTimeout(lost);
          lost = undefined;
          setLostServer(false);
          break;
        case "socket-closed":
          trace({ t: "socket-closed", code: event.code });
          // Short drops (a server restart) reconnect quietly.
          if (!event.byClient && !disposed) {
            lost ??= setTimeout(() => setLostServer(true), LOST_AFTER_MS);
          }
          break;
        case "peer-closed":
          trace({ t: "peer-closed", link: event.linkId });
          console.warn(
            `fidant: sender dropped a connection: ${event.reason}${event.name ? ` (${event.name})` : ""}`,
          );
          break;
        case "signal-key-failed":
          console.warn("fidant: sender dropped a connection: signal-key");
          break;
        case "connection-closed":
          trace({ t: "peer-closed", link: event.linkId });
          setChecks((all) => {
            if (!Object.hasOwn(all, event.linkId)) {
              return all;
            }
            const { [event.linkId]: _closed, ...rest } = all;
            return rest;
          });
          break;
        case "path":
          trace({ t: "path", path: event.path, link: event.linkId });
          break;
        case "relay-added":
          trace({ t: "relay-added", link: event.linkId });
          break;
        case "check-number":
          setChecks((all) => ({ ...all, [event.linkId]: { number: event.number } }));
          break;
        case "hello":
          setMail(event.mail);
          break;
        default:
          break;
      }
    };

    // The controller (@fidant/transfer/sender-controller) hosts the links, answers the server and
    // runs each connection; this socket's hook only feeds the trace log.
    const controller = createSenderController({
      signaling: connectSignaling({
        url: defaultSignalingUrl(),
        onMessage: (...args) => {
          const event = fromMessage(...args);
          if (event) {
            trace(event);
          }
        },
      }),
      origin: location.origin,
      payload: () => fileRef.current && { ...fileRef.current, from: fromRef.current },
      // A request's form (decision 0107). The page's own request waits for Submit; a pasted one
      // goes only to a one-to-one, one-field form of this page's kind, and is removed otherwise.
      onForm: async (linkId, fields, _signal, group) => {
        if (!submitting) {
          const only = singleField(fields);
          const plain = fileRef.current?.plain;
          if (plain && only && !group && (only.kind === "text") === textRef.current) {
            return { ...plain(), from: fromRef.current };
          }
          controllerRef.current?.remove(linkId);
          // A group's request is answered on its own page, which lets go of the link (0108 point 5).
          setRequestError(group ? "group" : "otherKind");
          throw new Error("the request asks for something else");
        }
        const shown = formRef.current;
        if (shown && (!sameFields(shown, fields) || group !== groupRef.current)) {
          // Never the new form under the old input: the page stops hosting and says to reload.
          controllerRef.current?.remove(linkId);
          setFormChanged(true);
          throw new Error("the request's form changed");
        }
        formRef.current = fields;
        groupRef.current = group;
        setGroup(group);
        setForm(fields);
        if (group && !submittedRef.current) {
          // A group's page lets go of the link while its user fills in the form, so others can
          // submit meanwhile; Submit hosts it again with the same key pair (0108 point 5).
          controllerRef.current?.remove(linkId);
          throw new Error("a group's request is hosted again at Submit");
        }
        return answerRef.current.promise;
      },
      relay: "refused",
      asks: true,
      capabilities: ALL_CAPABILITIES,
      onChange,
      onEvent,
    });
    controllerRef.current = controller;

    // Closing the tab ends every transfer, so ask first while any is unfinished.
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      // A request hosted before Submit has nothing on its way.
      if (
        (!submitting || submittedRef.current) &&
        senderRef.current.recipients.some((r) => r.status !== "delivered")
      ) {
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    // Once the page is really going, close the peers so recipients hear it now, not when ICE
    // consent runs out about 15 s later. Unless the page may come back from the back-forward
    // cache, also close signaling with 1000, so the server frees every attempt at once instead
    // of holding it for a takeover (0033).
    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted) {
        controller.closeConnections();
      } else {
        void controller.close();
      }
    };
    window.addEventListener("pagehide", onPageHide);

    return () => {
      disposed = true;
      clearTimeout(lost);
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pagehide", onPageHide);
      hashAbortRef.current?.abort();
      void controller.close();
      controllerRef.current = undefined;
    };
  }, [preview === undefined]);

  useEffect(() => {
    if (!preview) {
      return;
    }
    const state = preview.sender ?? initialSenderState;
    senderRef.current = state;
    setSender(state);
    setFile(preview.file);
    if (!submitting) {
      filesRef.current = preview.file && preview.text === undefined ? [preview.file] : [];
      setFiles(filesRef.current);
    }
    setHash(preview.hash ?? { status: "none" });
    setChecks(preview.checks ?? {});
    setLostServer(preview.lostServer ?? false);
    setMail(preview.mail ?? false);
    setUseEmail(preview.useEmail ?? false);
    setLinkKind(preview.linkKind ?? (preview.useEmail ? "check" : startKind));
    setFrom(preview.from ?? "");
    setFileError(preview.fileError ?? "");
    setNameError(preview.nameError ?? "");
    setFromError(preview.fromError ?? "");
    setEmailError(preview.emailError ?? false);
    setTextLength(preview.text?.length ?? 0);
    if (!submitting) {
      setSecretOpen(preview.text !== undefined);
    }
    setContinued(preview.continued ?? state.recipients.length > 0);
    setAtLinks(preview.atLinks ?? state.recipients.length > 0);
    if (submitting) {
      formRef.current = preview.form;
      setForm(preview.form);
      groupRef.current = preview.group ?? false;
      setGroup(groupRef.current);
      setFormChanged(preview.formChanged ?? false);
      submittedRef.current = preview.submitted ?? false;
      setSubmitted(submittedRef.current);
      setBroken(preview.broken ?? false);
    }
    // The box is not a controlled field, so its text is set here, or as it mounts (defaultValue).
    const box = document.getElementById(id("text"));
    if (box instanceof HTMLTextAreaElement) {
      box.value = preview.text ?? "";
    }
  }, [preview]);

  // The file the CLI handed over, while it is one of the page's files. Let go of, so the
  // CLI stops, as soon as it no longer is: removed, cleared or a new send (decision 0085). The
  // page closing lets go of it through the handoff's own close.
  const heldRef = useRef<HandedFile | undefined>(undefined);
  /** Prepares what goes: `secret` when the only item is the secret box's text, which goes in one CHUNK. */
  const prepare = (items: readonly FileSource[], secret = false) => {
    hashAbortRef.current?.abort(new Error("a different file was chosen"));
    hashAbortRef.current = undefined;
    // Request mode sends its one item plain; a send, a bundle of every item (0111).
    const chosen = items.length === 0 ? undefined : submitting ? items[0] : bundleSource(items);
    setFile(chosen);
    if (chosen && senderRef.current.fileLost) {
      // A file after a lost one: the page showed no picker while links existed, so none are left.
      // The relay box keeps its tick, so the relay follows it.
      controllerRef.current?.reset(allowRelay ? "allowed" : "refused");
    }
    if (!chosen) {
      fileRef.current = undefined;
      setHash({ status: "none" });
      return;
    }
    const controller = new AbortController();
    hashAbortRef.current = controller;
    // Hashed once; every recipient's transfer awaits the same promise. A lone secret's bundle
    // keeps to one CHUNK too.
    const prepared = (file: FileSource): Prepared => ({
      file,
      sha256: hashFile(file, controller.signal),
      ...(secret && { minChunkBytes: MAX_TEXT_BYTES }),
    });
    const only = items.length === 1 ? items[0] : undefined;
    let plain: Prepared | undefined;
    const plainOnce = only
      ? () => {
          if (!plain) {
            plain = prepared(only);
            // Its failure shows through the transfer that sends it, if any.
            plain.sha256.catch(() => {});
          }
          return plain;
        }
      : undefined;
    // The page shows the checksum of what it sends to its links: the bundle's, or in request
    // mode the item's.
    const shown = submitting && plainOnce ? plainOnce() : prepared(chosen);
    const { sha256 } = shown;
    fileRef.current = { ...shown, ...(plainOnce && { plain: plainOnce }) };
    setHash({ status: "preparing" });
    sha256.then(
      (digest) => {
        if (!controller.signal.aborted) {
          setHash({ status: "ready", hex: toHex(digest) });
        }
      },
      () => {
        if (!controller.signal.aborted) {
          setHash({ status: "failed" });
        }
      },
    );
  };

  /**
   * The send page's items: `next` as its files, in order, then the secret box's text. A text too
   * long to send holds the whole send back, as it held back a secret sent alone.
   */
  const setItems = (next: FileSource[]) => {
    if (heldRef.current && !next.includes(heldRef.current)) {
      heldRef.current.close();
      heldRef.current = undefined;
    }
    filesRef.current = next;
    setFiles(next);
    const typed = secretTextRef.current;
    const secretItem = textFile(typed);
    // ponytail: every change, each key in the secret box included, hashes the whole send again,
    // files and all; hash at Continue instead if large files make typing slow.
    prepare(
      typed.length > MAX_TEXT_LENGTH ? [] : secretItem ? [...next, secretItem] : next,
      !!secretItem && next.length === 0,
    );
  };

  /**
   * Takes chosen files, from the picker or the CLI, after the send's files. A pick is taken whole
   * or refused whole, with an error, and a refused one changes nothing. False when refused.
   */
  const choose = (chosen: readonly FileSource[]): boolean => {
    const next = submitting ? chosen.slice(0, 1) : [...filesRef.current, ...chosen];
    const problem =
      chosen.map(fileProblem).find(Boolean) ??
      (next.length + (secretOpen && !submitting ? 1 : 0) > MAX_ITEMS ? "tooMany" : "");
    setFileError(problem);
    if (problem) {
      if (submitting) {
        // Request mode's one file: a refused one leaves it with none.
        prepare([]);
      }
      return false;
    }
    if (submitting) {
      prepare(next);
    } else if (chosen.length > 0) {
      setItems(next);
    }
    const [first] = chosen;
    setCue(
      !first
        ? null
        : chosen.length === 1
          ? { kind: "file", name: first.name, size: first.size }
          : { kind: "files", count: chosen.length, size: chosen.reduce((n, f) => n + f.size, 0) },
    );
    if (first) {
      // The next control of this step: Continue, or in request mode, which asks for the name after
      // the file, the name.
      requestAnimationFrame(() =>
        document.getElementById(id(submitting ? "from" : "continue"))?.focus(),
      );
    }
    return true;
  };

  const closeSecret = () => {
    secretTextRef.current = "";
    setSecretOpen(false);
    setTextLength(0);
  };

  // No item, an empty picker and no file error.
  const clearItems = () => {
    closeSecret();
    if (submitting) {
      prepare([]);
    } else {
      setItems([]);
    }
    const input = document.getElementById(id("file"));
    if (input instanceof HTMLInputElement) {
      input.value = "";
    }
    setFileError("");
  };

  // Add secret opens the box beside the files. Pressed again, it only moves focus.
  const openSecret = () => {
    if (!secretOpen) {
      dropHandoff();
      setCue(null);
      setSecretOpen(true);
    }
    // After the render that brings the box.
    requestAnimationFrame(() => document.getElementById(id("text"))?.focus());
  };

  // The secret's Remove: the box goes, the files stay, and focus goes back to Add secret.
  const removeSecret = () => {
    closeSecret();
    setItems(filesRef.current);
    requestAnimationFrame(() => document.getElementById(id("add-secret"))?.focus());
  };

  // A file's Remove: focus goes to the Remove now in its place, the one before it, or Add file.
  const removeFile = (index: number) => {
    setItems(filesRef.current.filter((_, i) => i !== index));
    setFileError("");
    setCue(null);
    requestAnimationFrame(() => {
      const buttons = document.querySelectorAll<HTMLElement>(`#${id("files")} button`);
      (buttons[index] ?? buttons[index - 1] ?? document.getElementById(id("file")))?.focus();
    });
  };

  // The pending handoff. A file the person picks, a link they add or a new send wins, and the
  // CLI is told so it stops (decision 0052). Cleared once the handoff ends either way.
  const handoffRef = useRef<LocalHandoffHandle | undefined>(undefined);
  const dropHandoff = () => {
    setFromCli(false);
    handoffRef.current?.drop();
    handoffRef.current = undefined;
  };

  const onFileChange = (event: Event) => {
    dropHandoff();
    const input = event.currentTarget as HTMLInputElement;
    // Copied first: clearing the input empties its list.
    const picked = Array.from(input.files ?? []);
    // The send page lists what it took, so its input stays empty for the next pick. Request mode's
    // input shows its file, unless refused.
    if (!choose(picked) || !submitting) {
      input.value = "";
    }
  };

  // A file handed over by the CLI (`fidant browser <file>`, lib/local-file.ts). The token is
  // single use, so it leaves the address at once.
  useEffect(() => {
    const handoff = preview || submitting ? undefined : parseHandoffFragment(location.hash);
    if (!handoff) {
      return;
    }
    history.replaceState(history.state, "", location.pathname + location.search);
    const handed = startLocalHandoff(handoff);
    handoffRef.current = handed;
    let closed = false;
    const settled = () => {
      setFromCli(false);
      if (handoffRef.current === handed) {
        handoffRef.current = undefined;
      }
    };
    setFileError("");
    setFromCli(true);
    handed.file.then(
      (taken) => {
        settled();
        if (
          takesHandoff({
            aborted: handed.dropped || closed,
            hasRecipients: senderRef.current.recipients.length > 0,
            hasFile: !!fileRef.current,
          })
        ) {
          if (choose([taken])) {
            heldRef.current = taken;
            // The CLI stopped while the page held the file: reads fail from here on. With links,
            // the controller's `fileLost` fails every one that hasn't got it, so the next host
            // leaves them out, and the page lets go of every item, so nobody can be added. Without,
            // the page lets go of this file only, and the rest stays its send.
            taken.onLost(() => {
              if (heldRef.current === taken) {
                const linked = senderRef.current.recipients.length > 0;
                if (linked) {
                  controllerRef.current?.fileLost();
                  clearItems();
                } else {
                  setItems(filesRef.current.filter((f) => f !== taken));
                }
                setFileError(linked ? "localLostLinks" : "localLost");
              }
            });
          } else {
            // The page's file check refused it, so it never became the page's file: tell the
            // CLI, which then stops (decision 0085's point 9).
            handed.drop();
          }
        } else {
          // Not taken: tell the CLI, which then stops (decision 0085's point 9).
          handed.drop();
        }
      },
      (error: unknown) => {
        settled();
        if (!handed.dropped && !closed) {
          setFileError(
            blocksLoopback() ? "localSafari" : unreachable(error) ? "localBlocked" : "local",
          );
        }
      },
    );
    return () => {
      closed = true;
      handed.close();
    };
  }, []);

  /** Checks the sender's name as the first link locks it. False, with the field focused, if it can't go. */
  const lockFrom = () => {
    const typed = from.trim();
    // What goes and, on a link, each item in it.
    const items = submitting
      ? [file]
      : [file, ...filesRef.current, textFile(secretTextRef.current)];
    const problem = hasForbiddenCharacters(typed)
      ? "unsafe"
      : items.some((item) => item && !metaFits(item, typed))
        ? "tooLong"
        : "";
    setFromError(problem);
    if (problem) {
      document.getElementById(id("from"))?.focus();
      return false;
    }
    fromRef.current = typed;
    return true;
  };

  const onAdd = (event: Event) => {
    event.preventDefault();
    dropHandoff();
    // A click or a key press: from here on the page may beep when a link needs an answer.
    armSound();
    const form = event.currentTarget as HTMLFormElement;
    const input = form.elements.namedItem("name") as HTMLInputElement | null;
    const listed = senderRef.current.recipients;
    const name = forChat
      ? nextChannelCard(
          forChat,
          listed.map((r) => r.name),
        )
      : (input?.value.trim() ?? "");
    if (!name) {
      setNameError("missing");
      input?.focus();
      return;
    }
    if (listed.some((r) => r.name === name)) {
      setNameError("taken");
      input?.focus();
      return;
    }
    setNameError("");
    const emailInput = form.elements.namedItem("email") as HTMLInputElement | null;
    const email = emailInput?.value.trim() ?? "";
    // The field exists only once the sender opted in to email, and then it needs a real address.
    if (emailInput && !isAddress(email)) {
      setEmailError(true);
      emailInput?.focus();
      return;
    }
    if (listed.length === 0 && !lockFrom()) {
      return;
    }
    const first = listed.length === 0;
    const linkId = controllerRef.current?.add(name, {
      check: linkKind === "check",
      ...(email && { email: { to: email, from: fromRef.current, lang } }),
    });
    if (linkId && forChat) {
      setChannelLinks((s) => new Set(s).add(linkId));
    }
    form.reset();
    input?.focus();
    if (first) {
      // Step 3 appears below the fold; the page stays where it is and focus stays for the next name.
      setCue({ kind: "links" });
    }
  };

  // Submits to a request link (decision 0063): the request's own link, with this page's job key sent
  // first on each new attempt. Its fingerprint is the check, so it has no safety number. Returns what
  // went wrong, "from" when the name field holds the problem, or "" once the request is listed.
  const submitTo = async (request: RequestLink): Promise<RequestError | "from"> => {
    if (findRecipient(senderRef.current, request.linkId)) {
      return "taken";
    }
    // Request mode hosts before the name is typed: its Submit reads the name.
    if (!submitting && senderRef.current.recipients.length === 0 && !lockFrom()) {
      return "from";
    }
    // One job key pair per request link and public key (the secret derives from both): the
    // requester's page pins the first key it sees, so a Remove and a new Submit offer the same one
    // (request.ts: once per job). Concurrent submits share the promise.
    const cacheKey = `${request.linkId}#${request.publicKey}`;
    let pending = targetsRef.current.get(cacheKey);
    if (!pending) {
      pending = joinRequest(request);
      targetsRef.current.set(cacheKey, pending);
    }
    let target: RequestTarget;
    try {
      target = await pending;
    } catch {
      // The key isn't a point on the curve. The rejected promise stays: the same key fails again.
      return "invalid";
    }
    // A submit that ran while the key pair was made took the request, with this same key.
    if (findRecipient(controllerRef.current?.state() ?? senderRef.current, request.linkId)) {
      return "taken";
    }
    const listed = senderRef.current.recipients;
    const names = new Set(listed.map((r) => r.name));
    let n = 1;
    while (names.has(t.send.submit.name(n))) {
      n += 1;
    }
    const { linkId } = target.link;
    const controller = controllerRef.current;
    controller?.add(submitting ? t.submit.cardName : t.send.submit.name(n), {
      request: target,
    });
    // Refused if the list filled up, or took the same request, while the key pair was made. The
    // recipient that holds this target's key is the one the page sends, so only it gets a fingerprint.
    if (!controller || findRecipient(controller.state(), linkId)?.jobKey !== target.jobKey) {
      return "taken";
    }
    setFingerprints((all) => ({ ...all, [linkId]: target.fingerprint }));
    // Request mode hosts on open: its Submit announces the step instead.
    if (listed.length === 0 && !submitting) {
      setCue({ kind: "links" });
    }
    return "";
  };

  // The send page's field: a pasted request link.
  const onSubmitRequest = async (event: Event) => {
    event.preventDefault();
    dropHandoff();
    armSound();
    const form = event.currentTarget as HTMLFormElement;
    const input = form.elements.namedItem("request") as HTMLInputElement | null;
    const pasted = parseRequestLink(input?.value ?? "");
    const problem = !pasted
      ? "invalid"
      : pasted.origin !== location.origin
        ? "origin"
        : await submitTo(pasted);
    if (problem === "from") {
      setRequestError("");
      return;
    }
    setRequestError(problem);
    if (!problem) {
      form.reset();
    }
    input?.focus();
  };

  // Request mode hosts the page's own request link as soon as the page opens, so the requester's
  // page can send its form (decision 0107). After the effect that makes the controller.
  const hostHere = async () => {
    if (!requestLink) {
      return;
    }
    const problem = await submitTo(requestLink);
    if (problem === "invalid") {
      void controllerRef.current?.close();
      setBroken(true);
    } else if (problem !== "from") {
      setRequestError(problem);
    }
  };
  useEffect(() => {
    if (!preview && !broken) {
      void hostHere();
    }
  }, []);

  // Request mode's Submit, in step 1: hands what was filled in to the waiting form, then on to its card.
  const onSubmitHere = () => {
    const plain = fileRef.current?.plain;
    if (!plain || !lockFrom()) {
      return;
    }
    armSound();
    submittedRef.current = true;
    setSubmitted(true);
    answerRef.current.resolve({ ...plain(), from: fromRef.current });
    // A group's page let go of the link once it had the form: it hosts it again, reads the form
    // again on that pairing and sends only if it is unchanged (0108 point 5).
    if (groupRef.current) {
      void hostHere();
    }
    setCue({ kind: "links" });
    requestAnimationFrame(goToLinks);
  };

  const onRemove = (linkId: string) => {
    if (submitting) {
      // Unlocks step 1 to change what is submitted, and hosts again with a new answer to wait for,
      // except for a group, whose page holds the link only from Submit (0108 point 5).
      controllerRef.current?.remove(linkId);
      submittedRef.current = false;
      setSubmitted(false);
      answerRef.current = answer();
      if (!groupRef.current) {
        void hostHere();
      }
      requestAnimationFrame(() => document.getElementById(id("send-title"))?.focus());
      return;
    }
    const list = senderRef.current.recipients;
    const index = list.findIndex((r) => r.linkId === linkId);
    const neighbour = list[index + 1] ?? list[index - 1];
    controllerRef.current?.remove(linkId);
    // The removed card held focus; refocus after the re-render.
    requestAnimationFrame(() => {
      const button = neighbour
        ? document.querySelector<HTMLElement>(`[data-remove="${neighbour.linkId}"]`)
        : null;
      (button ?? document.getElementById(id(forChat ? "add" : "recipient-name")))?.focus();
    });
  };

  // "Send a new file or secret", offered once every link has delivered, so nothing on its way is cut
  // off, clears this page. Like Remove on every card: each link stops being hosted. The name stays,
  // now unlocked.
  const startOver = () => {
    dropHandoff();
    const hadRecipients = senderRef.current.recipients.length > 0;
    // Back to its default, unticked (decision 0036): the reset re-hosts a page that still hosted
    // links with the relay refused again. A page that hosts none sends nothing: its next link
    // carries the setting.
    setAllowRelay(false);
    const controller = controllerRef.current;
    if (controller) {
      controller.reset();
    } else {
      // A dev preview has no controller, and its "New send" still clears the list.
      senderRef.current = initialSenderState;
      setSender(initialSenderState);
    }
    if (hadRecipients) {
      trace({ t: "new-transfer" });
    }
    setChecks({});
    clearItems();
    setNameError("");
    setFromError("");
    setEmailError(false);
    setUseEmail(false);
    setLinkKind(startKind);
    setNotifyAnswer(undefined);
    setContinued(false);
    setCue(null);
  };
  // The page a new send opened glides to its top and focuses its file picker.
  const takeFocus = () => {
    // After the render that brings back the picker and drops steps 2 and 3, and after App has moved
    // focus to the page's heading. Preact runs App's effects in a task it queues from the next frame,
    // from a frame callback asked for before this one, so a task queued from this one comes after.
    requestAnimationFrame(() =>
      setTimeout(() => {
        const top = document.getElementById(id("choose"));
        if (top) {
          glideTo(top);
        }
        document.getElementById(id("file"))?.focus({ preventScroll: true });
      }),
    );
  };
  // Only a new send after the page mounted clears it: a page that mounts during one has nothing to
  // clear. Before paint, so the old send never shows for a frame after the click. The page takes
  // focus only on that new send's place.
  const [cleared, setCleared] = useState(newSend.count);
  useLayoutEffect(() => {
    if (newSend.count !== cleared) {
      setCleared(newSend.count);
      startOver();
    }
    if (newSend.opens) {
      takeFocus();
    }
  }, [newSend.count, newSend.opens]);

  const hasRecipients = sender.recipients.length > 0;
  // Step 1's input locks with the first link, or in request mode, which hosts on open, with Submit.
  const inputLocked = submitting ? submitted : hasRecipients;
  // A label while the file can still be changed, plain text once the list locks it.
  const FileRow = inputLocked ? "div" : "label";
  const fileStatus =
    !text && (hash.status === "preparing" || hash.status === "failed") ? hash.status : undefined;
  const tooLong = textLength > MAX_TEXT_LENGTH;
  // The send page's items fill MAX_ITEMS, an open secret box counting as one: Add file turns off.
  const itemsFull = !submitting && files.length + (secretOpen ? 1 : 0) >= MAX_ITEMS;
  const full = sender.recipients.length >= MAX_LINKS;
  const pending = sender.recipients.some((r) => r.status !== "delivered");
  // In request mode nothing is on its way before Submit.
  const unfinished = pending && (!submitting || submitted);
  // The requester's page is newer and its form has a kind this page doesn't know, or
  // more fields than MAX_FIELDS (decisions 0107 and 0109).
  const outdated =
    submitting &&
    (sender.recipients[0]?.error === SENDER_OUTDATED || (form !== undefined && !asked && !several));
  // `#secret` in the address (a Slack reply or a link within the app) opens the box and focuses it,
  // unless links exist already. After App has moved focus to the page's heading, as takeFocus.
  useEffect(() => {
    if (secret && senderRef.current.recipients.length === 0) {
      // Each navigation to the anchor opens the box, as Add secret does.
      openSecret();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const frame = requestAnimationFrame(() => {
        timer = setTimeout(() => document.getElementById(id("text"))?.focus());
      });
      return () => {
        cancelAnimationFrame(frame);
        clearTimeout(timer);
      };
    }
  }, [secret]);
  const delivered = sender.recipients.filter((r) => r.status === "delivered").length;
  const allDone = hasRecipients && !pending;
  const someDelivered = delivered > 0;
  // Some link has left "waiting": a recipient opened it, or it moved on from there.
  const started = sender.recipients.some((r) => r.status !== "waiting");
  // Every link counts the same: a delivered one as 1, one on its way as the part that has gone.
  const progress =
    sender.recipients.reduce(
      (sum, r) =>
        sum +
        (r.status === "delivered"
          ? 1
          : r.status === "receiving" && file?.size
            ? Math.min(r.bytesSent / file.size, 1)
            : 0),
      0,
    ) / Math.max(sender.recipients.length, 1);
  const status: TransferStatus = unfinished ? "active" : allDone ? "done" : "idle";
  // The page is the only writer of its status: App never sets it. Each report carries the new send
  // this render had cleared up to, taken from render state, never from a ref read inside the
  // effect, so even if the effect ran in the render where App bumps the count, it would report the
  // old one and App would read it as idle.
  useEffect(() => onStatus({ status, newSend: cleared }), [onStatus, status, cleared]);
  // Asked only once there is a link to wait for, and never during prerender.
  useEffect(() => {
    if (hasRecipients) {
      setCanAskToNotify(notifyPermission() === "default");
    }
  }, [hasRecipients]);
  // One beep when a link asks for the relay, then louder ones, and a notification each time
  // where the sender turned them on. Only fixed text: the system keeps a notification.
  // Each ask has its own schedule, so one that shows or ends leaves the others' as they are.
  const asking = sender.recipients
    .filter((r) => r.ask !== undefined)
    .map((r) => r.linkId)
    .join();
  const askAlertsRef = useRef<AskAlerts | undefined>(undefined);
  useEffect(() => {
    if (preview) {
      return;
    }
    const alerts = askAlerts((nth, last) => {
      beep(nth);
      // Read through tRef, so a language change during an ask doesn't restart its schedule.
      return notify(tRef.current.send.askTitle, tRef.current.send.askBody, {
        requireInteraction: last,
      });
    });
    askAlertsRef.current = alerts;
    return () => {
      alerts.stop();
      askAlertsRef.current = undefined;
    };
  }, [preview]);
  // Link IDs have no commas (LINK_ID_PATTERN).
  useEffect(() => {
    askAlertsRef.current?.set(asking ? asking.split(",") : []);
  }, [asking, preview]);
  const sendingText = t.send.sendingBar(delivered, sender.recipients.length);
  const doneText = (text ? t.secret : t.send).allDone;
  const barText = unfinished
    ? `${sendingText}. ${t.send.keepOpen}.`
    : `${doneText}. ${t.send.closeTab}.`;
  // The trace drawer's facts: a lone file's own, or what goes.
  const about = (!submitting && !secretOpen && files.length === 1 && files[0]) || file;
  // Before the first link the bar names the open step, as its label and heading do.
  const title = submitting
    ? t.submit.title[asked ? (text ? "secret" : "file") : "request"]
    : post
      ? t.send.chat.title(post.channel)
      : t.send.title;
  const peopleHeading = forChat ? t.send.chat.heading(forChat) : t.send.peopleHeading;
  // Request mode has two steps: the file or secret, then its card.
  const steps = submitting ? 2 : 3;
  const step = (n: number) => t.send.step(n, steps);
  const linksHeading = submitting ? t.submit.statusHeading : t.send.linksHeading;
  const stepText = continued ? `${t.send.step(2)}: ${peopleHeading}` : `${step(1)}: ${title}`;
  // Step 2's explanation says what the hint would say before anything goes wrong, so the hint only reports problems.
  const recipientHint = !file
    ? tooLong
      ? t.secret.tooLong
      : text
        ? t.secret.first
        : hasRecipients
          ? undefined
          : t.send.fileFirst
    : full
      ? t.send.full(MAX_LINKS)
      : undefined;
  const wasChat = useRef(forChat !== undefined);
  useEffect(() => {
    if (wasChat.current && !forChat && document.activeElement?.id === id("add")) {
      document.getElementById(id("recipient-name"))?.focus();
    }
    wasChat.current = forChat !== undefined;
  }, [forChat]);
  const goToRecipients = () => {
    setContinued(true);
    // The frame comes after the render that adds step 2.
    requestAnimationFrame(() => {
      const target = document.getElementById(id("recipients"));
      if (target) {
        glideTo(target);
      }
      document
        .getElementById(id(forChat ? "add" : "recipient-name"))
        ?.focus({ preventScroll: true });
    });
  };

  // Once step 3's heading reaches the top, step 2 lets go of the height that kept step 3 out of view.
  useEffect(() => {
    if (!hasRecipients) {
      setAtLinks(false);
      return;
    }
    const links = document.getElementById(id("links"));
    if (atLinks || !links) {
      return;
    }
    const onScroll = () => {
      const margin = parseFloat(getComputedStyle(links).scrollMarginTop) || 0;
      const top = links.getBoundingClientRect().top;
      if (top <= margin + 1) {
        linksTopRef.current = top;
        setAtLinks(true);
      }
    };
    addEventListener("scroll", onScroll, { passive: true });
    return () => removeEventListener("scroll", onScroll);
  }, [hasRecipients, atLinks]);
  // The space goes from above step 3, so the page scrolls back by as much and nothing on screen moves.
  useLayoutEffect(() => {
    const before = linksTopRef.current;
    linksTopRef.current = undefined;
    const links = document.getElementById(id("links"));
    if (atLinks && before !== undefined && links) {
      scrollBy({ top: links.getBoundingClientRect().top - before, behavior: "instant" });
    }
  }, [atLinks]);

  // Like step 1's Continue: on to the first control of the next step, the first card's button, or
  // its status line once the card has no button left, as after delivery.
  const focusFirstCard = (links: HTMLElement, options?: FocusOptions) =>
    (
      links.querySelector<HTMLElement>("button") ??
      links.querySelector<HTMLElement>("[data-status]")
    )?.focus(options);
  const goToLinks = () => {
    const target = document.getElementById(id("links"));
    if (target) {
      glideTo(target);
      focusFirstCard(target, { preventScroll: true });
    }
  };

  // Step 2's Continue turns off once a link has started and the sender has reached step 3. If it
  // has focus then, for example after Page Down brought step 3 up, focus goes where a click on it
  // sends it, not to the page. This render reads the focus before the commit disables the button,
  // because a browser may drop a disabled button's focus before an effect could see it.
  const toLinksOff = started && atLinks;
  const toLinksFocusRef = useRef(false);
  if (toLinksOff && document.activeElement?.id === id("to-links")) {
    toLinksFocusRef.current = true;
  }
  useLayoutEffect(() => {
    if (toLinksOff && toLinksFocusRef.current) {
      toLinksFocusRef.current = false;
      // Step 3's top is in view when it turns off by scrolling, but not always when a link starts.
      const links = document.getElementById(id("links"));
      if (links) {
        focusFirstCard(links);
      }
    }
  }, [toLinksOff]);

  // The file the box shows: none while the item is a secret.
  const shownFile = text ? undefined : file;
  // One box before and after the list locks the file, so nothing below it moves.
  // With `empty`, it shows no file: the send page's Add file, whose files are listed above it.
  const fileBox = (margin: string, empty = false) => {
    const shown = empty ? undefined : shownFile;
    const off = inputLocked || itemsFull;
    return (
      <div
        class={`group relative flex flex-col justify-center ${margin} rounded-2xl border-2 ${shown ? "border-solid" : "border-dashed"} border-border bg-card ${off ? (empty ? "opacity-50" : "") : "transition-colors focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-primary hover:border-foreground/40 hover:bg-muted/40"}`}
      >
        {/* The send page's Add file stays, off, while the list locks the items or they are full, so nothing moves. */}
        {(!inputLocked || empty) && (
          <input
            id={id("file")}
            type="file"
            multiple={!submitting}
            disabled={off}
            required={submitting}
            class="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
            onChange={onFileChange}
            aria-invalid={fileError ? "true" : "false"}
            aria-describedby={fileError ? id("file-error") : undefined}
          />
        )}
        {shown ? (
          <FileRow
            class="flex items-center gap-3 px-4 py-4"
            {...(!inputLocked && { for: id("file") })}
          >
            <Icon name="file" class="size-8 flex-none text-muted-foreground" />
            <span class="min-w-0 flex-1">
              <span class="block font-semibold wrap-anywhere">{shown.name}</span>
              <span class="block text-muted-foreground">{formatBytes(shown.size, lang)}</span>
            </span>
            {!inputLocked && (
              <span class="font-medium underline underline-offset-4">{t.send.change}</span>
            )}
          </FileRow>
        ) : (
          <label
            for={id("file")}
            class="flex flex-col items-center gap-3 px-4 py-10 text-center text-muted-foreground sm:py-14 lg:py-20"
          >
            <span class="inline-flex size-14 items-center justify-center rounded-xl bg-muted text-foreground">
              <Icon name="file" class="size-7" />
            </span>
            <span>
              <strong class="text-foreground">
                {submitting ? t.send.chooseFile : t.send.addFile}
              </strong>{" "}
              {t.send.orDrop}
            </span>
          </label>
        )}
        {/* Rendered with the box, empty, so the note is announced when it appears; it waits for
          the browser's question about this device (FID-671). */}
        <p class="m-0" role="status">
          {fromCli && !file && !fileError && (
            <span class={`block px-4 pb-6 text-center ${hint}`}>{t.send.fromCommand}</span>
          )}
        </p>
      </div>
    );
  };
  // The name locks with the item once a link exists, so it belongs to this step.
  const nameField = (
    <div class={`${submitting ? "mt-6" : "mt-8"} ${field}`}>
      <Label htmlFor={id("from")}>
        {t.send.fromLabel} <span class="font-normal text-muted-foreground">{t.send.optional}</span>
      </Label>
      <Input
        id={id("from")}
        type="text"
        autoComplete="name"
        maxLength={MAX_FROM_LENGTH}
        value={from}
        onInput={(event) => {
          setFrom(event.currentTarget.value);
          setFromError("");
        }}
        disabled={inputLocked}
        aria-invalid={fromError ? "true" : "false"}
        aria-describedby={fromError ? `${id("from-error")} ${id("from-hint")}` : id("from-hint")}
      />
      {fromError && (
        <p id={id("from-error")} class={fieldError}>
          {t.send.fromError[fromError]}
        </p>
      )}
      <p id={id("from-hint")} class={`m-0 ${hint}`}>
        {submitting ? t.submit.fromHint : t.send.fromHint}
        {mail && ` ${t.send.fromHintEmail}`}
      </p>
    </div>
  );

  if (broken) {
    return (
      <Page tall>
        <Problem {...t.submit.broken} />
      </Page>
    );
  }

  return (
    <Page
      full
      banner={
        lostServer && (
          // A bar like the localhost bar, just below the header and held there while the page
          // scrolls. The header gives its height back to the page, so the top margin puts the bar
          // under it, and the bottom margin gives that back too: the page moves down by the bar's
          // height only, and nothing on it ends up under the bar.
          <p
            role="alert"
            data-banner="lost-server"
            class="sticky top-[calc(4rem+1px)] z-40 mt-[calc(4rem+1px)] -mb-[calc(4rem+1px)] bg-red-700 px-4 py-1.5 text-center text-sm text-white"
          >
            {text ? t.secret.lostServer : t.send.lostServer}
          </p>
        )
      }
    >
      <section id={id("choose")} aria-labelledby={id("send-title")}>
        <p class={stepLabel}>{step(1)}</p>
        <h1 id={id("send-title")} class="mt-0">
          {title}
        </h1>
        {post && <p class="m-0 text-muted-foreground">{post.workspace}</p>}
        {submitting ? (
          <p class={lede}>
            {t.submit.lede(several ? "several" : text ? "secret" : "file")}
            {!several && (
              <>
                {" "}
                {t.submit.script}{" "}
                <Link href="/how/cli" class="font-medium underline underline-offset-4">
                  fidant submit
                </Link>
                .
              </>
            )}
          </p>
        ) : (
          <p class={lede}>{t.send.lede}</p>
        )}
        {group && <p class={hint}>{t.submit.groupNote}</p>}

        {submitting && !asked && !several && (
          // Until the requester's page sends its form (decision 0107).
          <p class={`my-8 ${outdated ? fieldError : "text-muted-foreground"}`} role="status">
            {outdated ? t.submit.outdated : t.submit.waiting}
          </p>
        )}
        {/* A later attempt brought another form: the page shows it only after a reload. */}
        {formChanged && (
          <p class={`mt-8 ${fieldError}`} role="alert">
            {t.submit.formChanged}
          </p>
        )}
        {!submitting && nameField}
        {!submitting && files.length > 0 && (
          // The added files, in the order they go, each with Remove until the first link.
          <ul id={id("files")} class="my-8 flex list-none flex-col gap-3 p-0">
            {files.map((added, index) => (
              <li
                // Keyed by place: the same file may be added twice.
                key={index}
                class="flex items-center gap-3 rounded-2xl border-2 border-solid border-border bg-card px-4 py-4"
              >
                <Icon name="file" class="size-8 flex-none text-muted-foreground" />
                <span class="min-w-0 flex-1">
                  <span class="block font-semibold wrap-anywhere">{added.name}</span>
                  <span class="block text-muted-foreground">{formatBytes(added.size, lang)}</span>
                </span>
                {!inputLocked && (
                  <Button
                    type="button"
                    variant="link"
                    aria-label={t.send.removeFor(added.name)}
                    // Focus moves to the next Remove button, so a held Enter would remove it too.
                    onKeyDown={(event) => {
                      if (event.repeat) {
                        event.preventDefault();
                      }
                    }}
                    onClick={() => removeFile(index)}
                  >
                    {t.send.remove}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {(submitting ? text : secretOpen) && (
          <div class={`my-8 ${field}`}>
            <Label htmlFor={id("text")}>{asked ? asked.label : t.secret.label}</Label>
            <textarea
              id={id("text")}
              {...secretBox}
              defaultValue={preview?.text}
              disabled={inputLocked}
              required={submitting}
              onInput={(event) => {
                const value = event.currentTarget.value;
                setTextLength(value.length);
                if (submitting) {
                  prepare(
                    [textFile(value)].filter((item) => item !== undefined),
                    true,
                  );
                } else {
                  secretTextRef.current = value;
                  setItems(filesRef.current);
                }
              }}
              aria-invalid={tooLong ? "true" : "false"}
              aria-describedby={
                tooLong ? `${id("text-error")} ${id("text-hint")}` : id("text-hint")
              }
            />
            <p id={id("text-hint")} class={`m-0 ${hint}`}>
              {t.secret.hint(MAX_TEXT_LENGTH)}
            </p>
            {/* Always rendered so the status is announced; the count stays outside it so each key isn't read out. */}
            <p id={id("text-error")} class={tooLong ? fieldError : "-mt-2 mb-0"}>
              {tooLong && `${t.secret.count(textLength, MAX_TEXT_LENGTH)} `}
              <span role="status">{tooLong && t.secret.tooLong}</span>
            </p>
            {!submitting && !inputLocked && (
              <Button
                type="button"
                variant="link"
                className="self-start px-0"
                aria-label={t.send.removeSecret}
                onClick={removeSecret}
              >
                {t.send.remove}
              </Button>
            )}
          </div>
        )}
        {!submitting && (
          // Below the added items, side by side, or stacked on a narrow screen. Off while the list
          // locks the items, and still there, so step 1 keeps its height and nothing below it moves.
          // Add file is off too once the items are full, and Add secret once they are and hold none.
          <div class="my-8 grid gap-4 sm:grid-cols-2">
            {fileBox("", true)}
            <button
              type="button"
              id={id("add-secret")}
              aria-expanded={secretOpen}
              aria-controls={secretOpen ? id("text") : undefined}
              disabled={inputLocked || (itemsFull && !secretOpen)}
              onClick={openSecret}
              class={`flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-border bg-card px-4 py-10 text-center transition-colors not-disabled:hover:border-foreground/40 not-disabled:hover:bg-muted/40 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 sm:py-14 lg:py-20`}
            >
              <span class="inline-flex size-14 items-center justify-center rounded-xl bg-muted text-foreground">
                <Icon name="key" class="size-7" />
              </span>
              <strong class="text-foreground">{t.send.addSecret}</strong>
            </button>
          </div>
        )}
        {several && (
          // Keyed by the page's clears, so a new send empties it.
          <FormFill
            key={cleared}
            fields={several}
            id={id}
            disabled={inputLocked}
            onFill={(bundle) => prepare(bundle ? [bundle] : [])}
          />
        )}
        {asked?.kind === "file" && (
          <Label htmlFor={id("file")} className="mt-8 -mb-6">
            {asked.label}
          </Label>
        )}
        {asked?.kind === "file" && (file || !inputLocked) && fileBox("my-8")}
        {fileError && (
          <p id={id("file-error")} class={fieldError}>
            {t.send.fileError[fileError]}
          </p>
        )}
        {submitting && nameField}
        <Button
          type="button"
          id={id("continue")}
          className="mt-4"
          // Request mode: the form's fields are required, a text one with at least one character.
          disabled={
            !file ||
            tooLong ||
            inputLocked ||
            (submitting && ((!asked && !several) || formChanged || (text && textLength === 0)))
          }
          onClick={submitting ? onSubmitHere : goToRecipients}
          aria-describedby={submitting && requestError ? id("request-error") : undefined}
        >
          {submitting ? t.submit.submit : t.send.continue}
        </Button>
        {submitting && (
          <p
            id={id("request-error")}
            // aria-live, not role="alert": the paragraph is always rendered, and an empty alert
            // still counts as one.
            aria-live="assertive"
            class={requestError ? `mt-2 ${fieldError}` : "sr-only"}
          >
            {requestError && t.send.submit.error[requestError]}
          </p>
        )}
        {(file || text) && (
          // One line that is always there: the file's status, then the lock's hint. Both share a
          // grid cell and the hidden one keeps its space, so neither moves the page (see SwapLabel).
          // Once a link has delivered, Send a new file or secret in the bottom bar is the way out instead.
          // Its first line sits in the gap above step 2, so the gap is as tall as step 2's above step 3.
          <p class={`mt-2 -mb-[calc(0.5rem+1lh)] grid ${hint}`}>
            <span
              class={`col-start-1 row-start-1 ${inputLocked && !fileStatus && !someDelivered ? "" : "invisible"}`}
            >
              {submitting ? t.submit.locked : (text ? t.secret : t.send).locked}
            </span>
            {fileStatus === "preparing" && (
              <span class="col-start-1 row-start-1" role="status">
                {t.send.preparing}
              </span>
            )}
            {fileStatus === "failed" && (
              <span class="col-start-1 row-start-1 text-destructive" role="alert">
                {t.send.readFailed}
              </span>
            )}
          </p>
        )}
      </section>

      {continued && !submitting && (
        <section
          id={id("recipients")}
          class={`mt-12 scroll-mt-16 border-t border-border pt-8 ${hasRecipients && atLinks ? "" : lastStep}`}
          aria-labelledby={id("recipients-heading")}
        >
          <p class={stepLabel}>{t.send.step(2)}</p>
          <h2 id={id("recipients-heading")} class="m-0 text-[1.75rem] font-bold">
            {peopleHeading}
          </h2>
          <p class={lede}>
            {forChat ? t.send.chat.lede(text ? "secret" : "file", forChat) : t.send.peopleLede}
          </p>
          {post && !forChat && <p class={lede}>{t.send.chat.closed}</p>}
          <form
            class={formRows}
            onSubmit={onAdd}
            // A held Enter that started on the last Remove button lands here and would submit an empty name.
            onKeyDown={(event) => {
              if (event.repeat && event.key === "Enter") {
                event.preventDefault();
              }
            }}
            noValidate
          >
            <fieldset
              class="m-0 flex basis-full flex-col gap-2 border-0 p-0"
              disabled={!file || full}
            >
              <legend class="mb-2 p-0 text-sm font-medium">{t.send.linkKind.label}</legend>
              {/* Native radios, so arrows move the choice; each lies unseen over its label, which wears the look of a toggle. */}
              <div class="flex w-fit max-w-full gap-0.5 rounded-xl border border-border p-0.5">
                {LINK_KINDS.map((kind) => (
                  <label
                    key={kind}
                    class={`${buttonVariants({ variant: linkKind === kind ? "secondary" : "ghost", size: "sm" })} relative has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50`}
                  >
                    <input
                      type="radio"
                      name="kind"
                      value={kind}
                      class="absolute inset-0 m-0 cursor-pointer opacity-0 disabled:cursor-not-allowed"
                      checked={linkKind === kind}
                      onChange={() => setLinkKind(kind)}
                      aria-describedby={
                        kind === "check" && linkKind === "check" ? id("check-hint") : undefined
                      }
                    />
                    {t.send.linkKind[kind]}
                  </label>
                ))}
              </div>
            </fieldset>
            {!forChat && (
              <div class={`basis-full ${field}`}>
                <Label htmlFor={id("recipient-name")}>{t.send.recipientLabel}</Label>
                <Input
                  id={id("recipient-name")}
                  name="name"
                  type="text"
                  placeholder={t.send.recipientPlaceholder}
                  autoComplete="off"
                  maxLength={100}
                  disabled={!file || full}
                  onInput={() => setNameError("")}
                  aria-invalid={nameError ? "true" : "false"}
                  aria-describedby={
                    [nameError && id("name-error"), recipientHint && id("recipient-hint")]
                      .filter(Boolean)
                      .join(" ") || undefined
                  }
                />
                {nameError && (
                  <p id={id("name-error")} class={fieldError}>
                    {t.send.nameError[nameError]}
                  </p>
                )}
              </div>
            )}
            {mail && !forChat && (
              <div class={`basis-full ${field}`}>
                {/* Off by default: the safe way is to pass the link on yourself. */}
                <Label className="items-start leading-snug font-normal">
                  <input
                    type="checkbox"
                    class="mt-0.5 size-4 flex-none accent-primary"
                    checked={useEmail}
                    disabled={!file || full}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setUseEmail(checked);
                      // An emailed link passes our mail service, so it starts with the safety number.
                      if (checked) {
                        setLinkKind("check");
                      }
                      setEmailError(false);
                    }}
                  />
                  {t.send.emailChoice}
                </Label>
                {useEmail && (
                  <>
                    <Alert role="note" id={id("email-notice")}>
                      <AlertDescription>
                        {text ? t.secret.emailNotice : t.send.emailNotice}{" "}
                        <Link href="/how/link" class="font-medium underline underline-offset-4">
                          {t.send.emailMore}
                        </Link>
                      </AlertDescription>
                    </Alert>
                    <Label htmlFor={id("recipient-email")}>{t.send.emailLabel}</Label>
                    <Input
                      id={id("recipient-email")}
                      name="email"
                      type="email"
                      required
                      autoComplete="off"
                      maxLength={MAX_ADDRESS}
                      disabled={!file || full}
                      onInput={() => setEmailError(false)}
                      aria-invalid={emailError ? "true" : "false"}
                      aria-describedby={
                        emailError
                          ? `${id("email-error")} ${id("email-notice")}`
                          : id("email-notice")
                      }
                    />
                    {emailError && (
                      <p id={id("email-error")} class={fieldError}>
                        {t.send.emailError}
                      </p>
                    )}
                  </>
                )}
              </div>
            )}
            <div class="flex basis-full flex-wrap gap-2">
              <Button
                type="submit"
                id={id("add")}
                disabled={!file || full}
                aria-describedby={forChat && recipientHint ? id("recipient-hint") : undefined}
              >
                {forChat
                  ? t.send.chat.create(forChat)
                  : mail && useEmail
                    ? linkKind === "check"
                      ? t.send.addEmailCheck
                      : t.send.addEmail
                    : linkKind === "check"
                      ? t.send.addCheck
                      : t.send.add}
              </Button>
            </div>
          </form>
          {file && !full && linkKind === "check" && (
            <p id={id("check-hint")} class={`mb-0 ${hint}`}>
              {t.send.check.hint(text ? "secret" : "file")}
            </p>
          )}
          {recipientHint && (
            <p id={id("recipient-hint")} class={hint}>
              {recipientHint}
            </p>
          )}
          {!forChat && (
            <form class={`mt-6 ${formRows}`} onSubmit={onSubmitRequest} noValidate>
              <div class={`basis-full ${field}`}>
                <Label htmlFor={id("request-link")}>{t.send.submit.label}</Label>
                <Input
                  id={id("request-link")}
                  name="request"
                  type="url"
                  autoComplete="off"
                  spellcheck={false}
                  disabled={!file || full}
                  onInput={() => setRequestError("")}
                  aria-invalid={requestError ? "true" : "false"}
                  aria-describedby={
                    requestError
                      ? `${id("request-error")} ${id("request-hint")}`
                      : id("request-hint")
                  }
                />
                <p
                  id={id("request-error")}
                  aria-live="assertive"
                  class={requestError ? fieldError : "sr-only"}
                >
                  {requestError && t.send.submit.error[requestError]}
                </p>
                <p id={id("request-hint")} class={`m-0 ${hint}`}>
                  {t.send.submit.hint(text ? "secret" : "file")}
                </p>
              </div>
              <div class="flex basis-full flex-wrap gap-2">
                <Button type="submit" variant="outline" disabled={!file || full}>
                  {t.send.submit.submit}
                </Button>
              </div>
            </form>
          )}
          <details class="mt-6 text-[0.9rem]">
            <summary class="cursor-pointer text-muted-foreground">
              {t.send.connectionOptions}
            </summary>
            <div class="mt-4 flex items-start gap-2.5">
              <input
                type="checkbox"
                id={id("allow-relay")}
                class="mt-0.5 size-4 flex-none accent-primary"
                checked={allowRelay}
                aria-describedby={`${id("allow-relay")}-description`}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setAllowRelay(checked);
                  // Ticking it answers every open ask, so no recipient is left waiting.
                  controllerRef.current?.setRelay(checked);
                }}
              />
              <div class="flex flex-col gap-1">
                <Label htmlFor={id("allow-relay")} className="leading-snug">
                  {t.send.allowRelay}
                </Label>
                <p id={`${id("allow-relay")}-description`} class={`m-0 leading-snug ${hint}`}>
                  {t.send.allowRelayHint(text ? "secret" : "file")}
                </p>
              </div>
            </div>
          </details>
          {/* Leads to the links until the sender has reached them and the first one moves: from then on step 3 has their attention. */}
          <Button
            type="button"
            id={id("to-links")}
            className="mt-6"
            disabled={!hasRecipients || toLinksOff}
            onClick={goToLinks}
          >
            {t.send.continue}
          </Button>
        </section>
      )}

      {hasRecipients && (
        <section
          id={id("links")}
          class={`mt-12 scroll-mt-16 border-t border-border pt-8 ${lastStep}`}
          aria-labelledby={id("links-heading")}
        >
          <p class={stepLabel}>{step(steps)}</p>
          <h2 id={id("links-heading")} class="m-0 text-[1.75rem] font-bold">
            {linksHeading}
          </h2>
          <p class={lede}>
            {submitting
              ? t.submit.statusLede
              : forChat
                ? t.send.chat.linksLede(forChat)
                : t.send.linksLede}
          </p>
          <RecipientList
            recipients={sender.recipients}
            fileSize={file?.size ?? 0}
            statusText={text ? { ...t.send.status, ...t.secret.status } : t.send.status}
            onRemove={onRemove}
            onAllow={onAllow}
            checks={checks}
            fingerprints={fingerprints}
            onCheck={onCheck}
            onLater={onLater}
            visible={shown}
            chat={chat !== ""}
            post={post}
            channelLinks={channelLinks}
            postLead={t.send.chat.lead(text ? "secret" : "file")}
          />
        </section>
      )}

      <p class="sr-only" role="status">
        {cue?.kind === "file" && t.send.fileChosen(cue.name, formatBytes(cue.size, lang))}
        {cue?.kind === "files" && t.send.filesChosen(cue.count, formatBytes(cue.size, lang))}
        {cue?.kind === "links" && hasRecipients && `${step(steps)}: ${linksHeading}`}
      </p>
      <p class="sr-only" role="status">
        {(unfinished || allDone) && barText}
      </p>
      <p class="sr-only" role="status">
        {post && !forChat && t.send.chat.closed}
      </p>
      <div
        data-bottom-bar
        data-page-bar
        // White on emerald-700 is 5.5:1.
        class={`fixed inset-x-0 bottom-0 z-40 overflow-hidden bg-background/80 px-4 py-1.5 backdrop-blur-xl transition-colors duration-700 motion-reduce:transition-none ${allDone ? "text-white" : ""}`}
      >
        {/* The green that takes the bar once every link has delivered. It waits above the bar and
            slides down from the progress line, its soft lower edge first; 60 % of its height is
            solid, which covers the whole bar when it has landed. */}
        <div
          class={`absolute inset-x-0 top-0 h-[170%] bg-linear-to-b from-emerald-700 from-60% to-transparent transition-transform duration-700 ease-out motion-reduce:transition-none ${allDone ? "translate-y-0" : "-translate-y-full"}`}
          aria-hidden="true"
        />
        {/* The bar's top edge: a track that fills with what has gone through all links together.
            It is always there, and stays full in a lighter green once every link has delivered, so
            the bar never changes height. Its fill comes with the first link: the page is prerendered
            without links, and the CSP blocks the style attribute that sets the fill's width. */}
        <div class="absolute inset-x-0 top-0 h-1 bg-border" aria-hidden="true">
          {hasRecipients && (
            <div
              class={`h-full transition-[width,background-color] motion-reduce:transition-none ${allDone ? "bg-emerald-400" : "bg-emerald-600"}`}
              style={{ width: `${progress * 100}%` }}
            />
          )}
        </div>
        {/* As tall at every step: two lines of text with room around them, and three lines, which a
            phone beside Notify me needs, in the same height with less room. */}
        {/* The row with the text and Notify me is centred with the page's column, at most as wide;
            the Traces button is at the bar's right edge. On a phone the row takes what the button
            leaves. */}
        <div class="relative grid grid-cols-[1fr_minmax(0,36rem)_1fr] items-center">
          <div
            data-bar-row
            class="col-start-2 flex min-h-[3.95rem] min-w-0 items-center gap-2 sm:gap-3"
          >
            {/* All three texts share one grid cell, the hidden ones keeping their space, so the bar is
              as tall at a step as while sending and when done, whichever text wraps to more lines
              (see SwapLabel). While every link has delivered, the other two leave the cell, so the
              narrower text beside Send a new file or secret sets its height alone and fits in three
              rows at 320 px; a link added then brings them back with the button gone. The text gives
              way on a narrow phone, hyphenating a long word, or breaking it where the browser can't,
              so the buttons beside it stay on the screen. */}
            <p
              class="m-0 grid min-w-0 flex-1 text-[0.9rem] leading-snug font-medium hyphens-auto wrap-anywhere"
              aria-hidden="true"
            >
              <span
                class={`col-start-1 row-start-1 flex items-center gap-3 ${allDone ? "hidden" : unfinished ? "invisible" : ""}`}
              >
                <span class="flex size-4 flex-none items-center justify-center">
                  <span class="size-2 rounded-full bg-muted-foreground" />
                </span>
                <span>{stepText}</span>
              </span>
              <span
                class={`col-start-1 row-start-1 flex items-center gap-3 ${allDone ? "hidden" : unfinished ? "" : "invisible"}`}
              >
                {/* In a box as wide as the check that replaces it, so the text starts at the same place. */}
                <span class="flex size-4 flex-none items-center justify-center">
                  <span class="size-2 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
                </span>
                <span>
                  <span class="block">{sendingText}</span>
                  <span class="block font-normal text-muted-foreground">{t.send.keepOpen}</span>
                </span>
              </span>
              <span
                class={`col-start-1 row-start-1 flex items-center gap-2 sm:gap-3 ${allDone ? "" : "invisible"}`}
              >
                <Icon name="check" class="size-4 flex-none" />
                <span>
                  {/* Short, like "0 of 1 delivered" before it, so it fits beside Notify me on a phone;
                    the status line says it in full. */}
                  <span class="block">{t.send.doneTitle}</span>
                  <span class="block font-normal">{t.send.closeTab}</span>
                </span>
              </span>
            </p>
            {/* Once there is a link, Notify me while sending, the browser's answer and Send a new
              file or secret once done share one grid cell. That button is only there once done, so
              while sending the cell is as narrow as the bell and the bar's text keeps to two rows. */}
            {(hasRecipients || canAskToNotify || notifyAnswer) && (
              <div class="grid flex-none items-center justify-items-end">
                <Button
                  id={id("notify-me")}
                  type="button"
                  variant="outline"
                  size="sm"
                  // A bell alone on a phone, where the bar's text needs the room; the bell and the
                  // words from sm up. The words stay for screen readers either way.
                  className={`col-start-1 row-start-1 size-9 px-0 sm:h-7 sm:w-auto sm:px-2.5 ${unfinished && canAskToNotify ? "" : "invisible"}`}
                  title={t.send.notifyMe}
                  onClick={async () => {
                    const answer = await askToNotify();
                    if (answer !== "default") {
                      setCanAskToNotify(false);
                      setNotifyAnswer(answer === "granted" ? "on" : "blocked");
                    }
                  }}
                >
                  <Icon name="bell" class="size-4" />
                  <span class="sr-only sm:not-sr-only">{t.send.notifyMe}</span>
                </Button>
                {notifyAnswer && (
                  // Takes the focus the button held, and tells the sender what the browser answered.
                  // Invisible while the button is offered again after an earlier answer.
                  <p
                    id={id("notify-answer")}
                    tabIndex={-1}
                    role="status"
                    // Narrow, so the answer wraps instead of taking much width from the bar's text.
                    class={`col-start-1 row-start-1 m-0 w-max max-w-28 text-right text-[0.8rem] leading-tight ${canAskToNotify || allDone ? "invisible" : ""} text-muted-foreground`}
                  >
                    {notifyAnswer === "on" ? t.send.notifyOn : t.send.notifyBlocked}
                  </p>
                )}
                {hasRecipients && allDone && !submitting && (
                  // Only once every link has delivered, so it never cuts a transfer off.
                  <Button
                    type="button"
                    size="sm"
                    // On a phone it wraps to two short rows rather than squeezing the bar's text,
                    // narrow enough that the done text beside it keeps to three rows at 320 px.
                    className="col-start-1 row-start-1 bg-white text-emerald-800 hover:bg-white/90 focus-visible:border-white focus-visible:ring-white/60 max-sm:h-auto max-sm:max-w-28 max-sm:px-2 max-sm:py-1 max-sm:leading-tight max-sm:whitespace-normal"
                    onClick={onNewSend}
                  >
                    {t.send.newSend}
                  </Button>
                )}
              </div>
            )}
          </div>
          {/* At the bar's end on every step. */}
          <div class="col-start-3 flex justify-end pl-2 sm:pl-3">
            <TraceDrawer
              onGreen={allDone}
              visible={shown}
              traces={traces}
              facts={
                about && !text
                  ? [
                      [t.common.size, t.format.bytes(about.size)],
                      [t.common.type, about.type || t.common.typeMissing],
                      [
                        "SHA-256",
                        hash.status === "ready" ? <code>{hash.hex}</code> : t.send.hashPending,
                      ],
                    ]
                  : []
              }
            />
          </div>
        </div>
      </div>
    </Page>
  );
}
