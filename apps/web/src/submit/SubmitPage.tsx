// The submit page, which a request link opens (/s/<link ID>): fill in what the requester's page asks
// for, and it goes straight to that page (decisions 0063, 0105, 0107 and 0137).
//
// It shows one thing at a time. It hosts the request's link as soon as it opens, so the requester's
// page can connect and send its form, and until then it shows only that it waits. The form, the name
// and Submit come together. Step 2, the submission's own card, comes with Submit. A connection
// problem, or the question about our relay, shows in step 1 before Submit, because the form can't
// arrive until it is solved.
//
// The sender controller (@fidant/transfer/sender-controller, shared with the send page and the CLI)
// hosts the link, answers the server, runs the connection and sends the bundle. The page makes it
// with every capability, and owns what a person sees and does.
//
// What is filled in, its file names and the keys stay in this tab and go to the requester's page
// encrypted. The server gets only the link ID, attempt IDs, opaque sealed signals, refusal reasons,
// connection paths and the relay choice.

import { bundleSource, MAX_GROUP_FILES_BYTES } from "@fidant/transfer/bundle";
import { type Field, MAX_FIELDS, sameFields, singleField } from "@fidant/transfer/form";
import {
  fileProblem,
  hasForbiddenCharacters,
  MAX_FROM_LENGTH,
  metaFits,
} from "@fidant/transfer/frames";
import { joinRequest, parseRequestLink, type RequestTarget } from "@fidant/transfer/request";
import { type FileSource, hashFile, type SendPayload } from "@fidant/transfer/send-file";
import {
  ALL_CAPABILITIES,
  createSenderController,
  type SenderController,
  type SenderEvent,
} from "@fidant/transfer/sender-controller";
import {
  initialSenderState,
  type Recipient,
  SENDER_OUTDATED,
  type SenderAction,
  type SenderState,
} from "@fidant/transfer/sender-state";
import { connectSignaling } from "@fidant/transfer/signaling-client";
import { MAX_TEXT_BYTES, TEXT_TYPE } from "@fidant/transfer/text-secret";
import { useEffect, useReducer, useRef, useState } from "preact/hooks";
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { PageBar } from "../components/PageBar.tsx";
import { useI18n } from "../i18n/I18n.tsx";
import type { Messages } from "../i18n/site-en.ts";
import type { TransferStatus } from "../lib/favicon.ts";
import { formatBytes, toHex } from "../lib/format.ts";
import { armSound, askToNotify, beep, notify, notifyPermission } from "../lib/notify.ts";
import { defaultSignalingUrl } from "../lib/signaling-list.ts";
import { createTraceLog, fromMessage, recordAt, type TraceEvent } from "../lib/trace-log.ts";
import { type AskAlerts, askAlerts } from "../send/ask-alerts.ts";
import {
  field,
  glideTo,
  Icon,
  Link,
  LostServer,
  lastStep,
  lede,
  Page,
  Problem,
  stepLabel,
} from "../ui.tsx";
import { FormFill } from "./FormFill.tsx";
import { KeyCheck, problemOf, SubmissionCard, SubmitNotice } from "./SubmissionCard.tsx";

/** What was filled in, bundled, with its checksum on the way. */
type Prepared = { file: FileSource; sha256: Promise<Uint8Array>; minChunkBytes?: number };

type Hash =
  | { status: "none" }
  | { status: "preparing" }
  | { status: "ready"; hex: string }
  | { status: "failed" };

// Errors are kept as keys and turned into text in render, so they follow a language switch.
type ErrorOf<K extends "fromError" | "fileError"> = keyof Messages["send"][K] | "";

/** The answer to the form: Submit resolves it, and every attempt awaits it. */
const answer = () => Promise.withResolvers<SendPayload>();

/** How long the server may stay unreachable before the page says so. */
const LOST_AFTER_MS = 10_000;

/** The controller's name for its one link. Never shown or sent. */
const LINK_NAME = "request";

const hint = "text-[0.9rem] text-muted-foreground";
const fieldError = "m-0 text-destructive";
/** Beside a kept send page, whose elements have the same names. */
const id = (name: string) => `submit-${name}`;

/** A state the dev panel (src/dev) puts the page in. While one is set the page connects to nothing. */
export type SubmitPreview = {
  /** The form the requester's page sent, none yet when left out. */
  form?: Field[];
  /** The requester's name, none when left out. */
  requester?: string;
  group?: boolean;
  file?: FileSource;
  hash?: Hash;
  sender?: SenderState;
  number?: string;
  formChanged?: boolean;
  submitted?: boolean;
  lostServer?: boolean;
  broken?: boolean;
};

export function SubmitPage({
  request,
  onStatus,
  shown,
  preview,
}: {
  /** The request link's path and fragment. */
  request: string;
  /** Told "active" from Submit until the submission has arrived or was stopped, and then "done" if it arrived. */
  onStatus(status: TransferStatus): void;
  /** False while another page is showing and this one is kept hidden. */
  shown: boolean;
  preview?: SubmitPreview | undefined;
}) {
  const { t } = useI18n();
  // Parsed once: undefined when the link is broken.
  const [requestLink] = useState(() => parseRequestLink(location.origin + request));
  const [broken, setBroken] = useState(!requestLink);
  // The form from the requester's page, shown from its first FORM and compared with each later one.
  const [form, setForm] = useState<Field[] | undefined>(undefined);
  const formRef = useRef<Field[] | undefined>(undefined);
  // The name the requester typed, "" without one. Nobody checked it (decision 0145).
  const [requester, setRequester] = useState("");
  const [formChanged, setFormChanged] = useState(false);
  // Whether the form is a group request's (decision 0108): the page then holds its link only from
  // Submit until delivery.
  const [group, setGroup] = useState(false);
  const groupRef = useRef(false);
  const [submitted, setSubmitted] = useState(false);
  const submittedRef = useRef(false);
  // Every attempt gets the same answer, built and hashed once, so a drop resumes.
  const answerRef = useRef(answer());
  // What goes: the only item, or the bundle of several.
  const [file, setFile] = useState<FileSource | undefined>(undefined);
  // What `file` holds. The page shows the files' bytes only: a total with a text in it would show
  // the text's length (FID-781).
  const [going, setGoing] = useState<readonly FileSource[]>([]);
  const sentFiles = going.filter((item) => item.type !== TEXT_TYPE);
  const fileSize = sentFiles.reduce((sum, item) => sum + item.size, 0);
  const [hash, setHash] = useState<Hash>({ status: "none" });
  const [fileError, setFileError] = useState<ErrorOf<"fileError">>("");
  const [from, setFrom] = useState("");
  const [fromError, setFromError] = useState<ErrorOf<"fromError">>("");
  const [sender, setSender] = useState<SenderState>(initialSenderState);
  const [fingerprint, setFingerprint] = useState<string | undefined>(undefined);
  // The open connection's safety number: on screen only, gone with its connection.
  const [number, setNumber] = useState<string | undefined>(undefined);
  const [lostServer, setLostServer] = useState(false);
  const [canAskToNotify, setCanAskToNotify] = useState(false);
  const [notifyAnswer, setNotifyAnswer] = useState<"on" | "blocked" | undefined>(undefined);
  // Only in page memory.
  const [traces, addTrace] = useReducer(recordAt, "sender", createTraceLog);
  const trace = (event: TraceEvent) => addTrace({ event, at: Date.now() });

  // Mutable state used from network callbacks, outside render.
  const senderRef = useRef<SenderState>(initialSenderState);
  const fileRef = useRef<Prepared | undefined>(undefined);
  const hashAbortRef = useRef<AbortController | undefined>(undefined);
  // None while a dev preview is set: the page then connects to nothing.
  const controllerRef = useRef<SenderController | undefined>(undefined);
  // The job key pair, made once for the request link: the requester's page pins the first key it
  // sees, so a Remove and a new Submit offer the same one.
  const targetRef = useRef<Promise<RequestTarget> | undefined>(undefined);
  // Read when a notification fires, so a language switch mid-transfer applies to it.
  const tRef = useRef(t);
  tRef.current = t;

  // A lone file field has a drop box of its own; FormFill fills every other form.
  const single = form && singleField(form);
  const loneFile = single?.kind === "file" ? single : undefined;
  const fillable = form !== undefined && form.length <= MAX_FIELDS;
  // A script pipes in one text at most (0129), and gives the files and picks as arguments (0130).
  const scriptable = fillable && form.filter((f) => f.kind === "text").length <= 1;

  const recipient: Recipient | undefined = sender.recipients[0];
  const delivered = submitted && recipient?.status === "delivered";
  // Locked once the requester's page stopped it (decision 0125): nothing goes until Remove and a new Submit.
  const unfinished = submitted && !delivered && !recipient?.locked;
  // The requester's page is newer, and its form has a kind this page doesn't know or too many
  // fields (decisions 0107 and 0109).
  const outdated = recipient?.error === SENDER_OUTDATED || (form !== undefined && !fillable);
  const asking = recipient?.ask !== undefined ? recipient.linkId : undefined;

  /** Hosts the request's link, with this page's job key sent first on each new attempt. */
  const hostHere = async () => {
    if (!requestLink) {
      return;
    }
    targetRef.current ??= joinRequest(requestLink);
    // Undefined when the key isn't a point on the curve.
    const target = await targetRef.current.catch(() => undefined);
    if (!target) {
      void controllerRef.current?.close();
      setBroken(true);
      return;
    }
    if (controllerRef.current?.add(LINK_NAME, { request: target })) {
      setFingerprint(target.fingerprint);
    }
  };

  // Runs on mount, and again when a dev preview starts or ends. Everything it uses is read through refs.
  useEffect(() => {
    // A broken link opens no socket: there is nothing to submit to.
    if (preview || !requestLink) {
      return;
    }
    // The address holds the requester's public key and the link ID.
    trace({ t: "address-bar", request: true });
    trace({ t: "page-loaded", link: requestLink.linkId });
    let disposed = false;
    let lost: ReturnType<typeof setTimeout> | undefined;

    const onChange = (state: SenderState, action: SenderAction, previous: SenderState) => {
      if (state === previous) {
        return;
      }
      const before = previous.recipients[0]?.linkId;
      const after = state.recipients[0]?.linkId;
      if (before !== after) {
        if (before) {
          trace({ t: "link-removed", link: before });
        }
        if (after) {
          trace({ t: "link-added", link: after });
        }
      }
      senderRef.current = state;
      setSender(state);
      if (action.type === "receipt" && action.match) {
        const only = formRef.current && singleField(formRef.current);
        trace({ t: "delivered", secret: only?.kind === "text" });
        // A group's page lets go of the link once delivered, so a late join isn't refused `used`
        // by it (0108 point 5). Its card stays delivered.
        if (groupRef.current) {
          void controllerRef.current?.close();
        }
        // Only fixed text: the system keeps a notification outside the page.
        const { send, submit } = tRef.current;
        notify(submit.bar.done, `${submit.status.delivered}. ${send.closeTab}.`);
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
          setNumber(undefined);
          break;
        case "path":
          trace({ t: "path", path: event.path, link: event.linkId });
          break;
        case "relay-added":
          trace({ t: "relay-added", link: event.linkId });
          break;
        case "check-number":
          setNumber(event.number);
          break;
        default:
          break;
      }
    };

    const controller = createSenderController({
      signaling: connectSignaling({
        url: defaultSignalingUrl(),
        // Only feeds the trace log.
        onMessage: (...args) => {
          const event = fromMessage(...args);
          if (event) {
            trace(event);
          }
        },
      }),
      origin: location.origin,
      // What a request sends comes from `onForm`.
      payload: () => undefined,
      onForm: async (linkId, fields, _signal, isGroup, name) => {
        const known = formRef.current;
        if (known && (!sameFields(known, fields) || isGroup !== groupRef.current)) {
          // Never the new form under the old input: the page stops hosting and says to reload.
          controllerRef.current?.remove(linkId);
          // Nothing is going any more: the page stops being "sending" and the tab may close.
          submittedRef.current = false;
          setSubmitted(false);
          setFormChanged(true);
          throw new Error("the request's form changed");
        }
        formRef.current = fields;
        groupRef.current = isGroup;
        setGroup(isGroup);
        setRequester(name);
        setForm(fields);
        if (isGroup && !submittedRef.current) {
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
    void hostHere();

    // Closing the tab ends the transfer, so ask first from Submit until it has arrived or stopped.
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const [link] = senderRef.current.recipients;
      if (submittedRef.current && link?.status !== "delivered" && !link?.locked) {
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    // Once the page is really going, close the peer so the requester hears it now, not when ICE
    // consent runs out. Unless the page may come back from the back-forward cache, also close
    // signaling, so the server frees the attempt at once instead of holding it for a takeover (0033).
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
    senderRef.current = preview.sender ?? initialSenderState;
    setSender(senderRef.current);
    formRef.current = preview.form;
    setForm(preview.form);
    setRequester(preview.requester ?? "");
    groupRef.current = preview.group ?? false;
    setGroup(groupRef.current);
    setFormChanged(preview.formChanged ?? false);
    submittedRef.current = preview.submitted ?? false;
    setSubmitted(submittedRef.current);
    setFile(preview.file);
    setGoing(preview.file ? [preview.file] : []);
    setHash(preview.hash ?? { status: "none" });
    setFileError("");
    setFingerprint("q3J9xT2mVb7LkP0sWd4HfA");
    setNumber(preview.number);
    setLostServer(preview.lostServer ?? false);
    setBroken(preview.broken ?? false);
  }, [preview]);

  const status: TransferStatus = unfinished ? "active" : delivered ? "done" : "idle";
  useEffect(() => onStatus(status), [onStatus, status]);
  useEffect(() => {
    if (submitted) {
      setCanAskToNotify(notifyPermission() === "default");
    }
  }, [submitted]);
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

  // One beep when the request asks for the relay, then louder ones, and a notification each time
  // where the submitter turned them on.
  const askAlertsRef = useRef<AskAlerts | undefined>(undefined);
  useEffect(() => {
    if (preview) {
      return;
    }
    const alerts = askAlerts((nth, last) => {
      beep(nth);
      return notify(tRef.current.submit.askTitle, tRef.current.send.askBody, {
        requireInteraction: last,
      });
    });
    askAlertsRef.current = alerts;
    return () => {
      alerts.stop();
      askAlertsRef.current = undefined;
    };
  }, [preview]);
  useEffect(() => {
    askAlertsRef.current?.set(asking ? [asking] : []);
  }, [asking, preview]);

  /**
   * Bundles the form's items in order (0114) and hashes them once. `padded` for a form of one text
   * or choice, which goes in one CHUNK, so its size doesn't show which it is.
   */
  const prepare = (items: readonly FileSource[], padded = false) => {
    hashAbortRef.current?.abort(new Error("a different answer was filled in"));
    hashAbortRef.current = undefined;
    setGoing(items);
    if (items.length === 0) {
      fileRef.current = undefined;
      setFile(undefined);
      setHash({ status: "none" });
      return;
    }
    const bundle = bundleSource(items);
    setFile(items.length === 1 ? items[0] : bundle);
    const controller = new AbortController();
    hashAbortRef.current = controller;
    const sha256 = hashFile(bundle, controller.signal);
    fileRef.current = { file: bundle, sha256, ...(padded && { minChunkBytes: MAX_TEXT_BYTES }) };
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

  const onFileChange = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const picked = input.files?.[0];
    const problem = !picked
      ? ""
      : fileProblem(picked) ||
        // A group request's one file (decision 0116, point 5).
        (groupRef.current && picked.size > MAX_GROUP_FILES_BYTES ? "groupTooBig" : "");
    setFileError(problem);
    prepare(picked && !problem ? [picked] : []);
    if (problem) {
      input.value = "";
    } else if (picked) {
      // The next control of this step.
      requestAnimationFrame(() => document.getElementById(id("from"))?.focus());
    }
  };

  const onSubmit = () => {
    const payload = fileRef.current;
    if (!payload) {
      return;
    }
    const name = from.trim();
    const problem = hasForbiddenCharacters(name)
      ? "unsafe"
      : file && !metaFits(file, name)
        ? "tooLong"
        : "";
    setFromError(problem);
    if (problem) {
      document.getElementById(id("from"))?.focus();
      return;
    }
    // A click or a key press: from here on the page may beep when the request needs an answer.
    armSound();
    submittedRef.current = true;
    setSubmitted(true);
    answerRef.current.resolve({ ...payload, from: name });
    // A group's page let go of the link once it had the form: it hosts it again, reads the form
    // again on that pairing and sends only if it is unchanged (0108 point 5).
    if (groupRef.current) {
      void hostHere();
    }
    // After the render that adds step 2. Its heading says where the submitter is.
    requestAnimationFrame(() => {
      const step = document.getElementById(id("status-step"));
      if (step) {
        glideTo(step);
      }
      document.getElementById(id("status-heading"))?.focus({ preventScroll: true });
    });
  };

  // Unlocks step 1 to change what is submitted, and hosts again with a new answer to wait for,
  // except for a group, whose page holds the link only from Submit (0108 point 5).
  const onRemove = () => {
    const [link] = senderRef.current.recipients;
    if (link) {
      controllerRef.current?.remove(link.linkId);
    }
    submittedRef.current = false;
    setSubmitted(false);
    answerRef.current = answer();
    if (!groupRef.current) {
      void hostHere();
    }
    requestAnimationFrame(() => document.getElementById(id("title"))?.focus());
  };

  const onAllow = () => {
    if (!asking) {
      return;
    }
    controllerRef.current?.allow(asking);
    // The button goes with the ask; the status line, or before Submit the page's title, takes its focus.
    requestAnimationFrame(() =>
      document.getElementById(id(submittedRef.current ? "status" : "title"))?.focus(),
    );
  };

  if (broken) {
    return (
      <Page tall>
        <Problem {...t.submit.broken} />
      </Page>
    );
  }

  // A text typed into a lone field is ready at once, so it has no status.
  const fileStatus =
    single?.kind !== "text" && (hash.status === "preparing" || hash.status === "failed")
      ? hash.status
      : "";
  const blocked = outdated || formChanged;
  const troubled = problemOf(recipient, t.submit) !== undefined;

  return (
    <Page full banner={lostServer && <LostServer>{t.submit.lostServer}</LostServer>}>
      <section aria-labelledby={id("title")}>
        <p class={stepLabel}>{t.send.step(1, 2)}</p>
        {/* Takes focus after Remove. */}
        <h1 id={id("title")} class="mt-0" tabIndex={-1}>
          {t.submit.title}
        </h1>
        <p class={lede}>{t.submit.lede}</p>

        {outdated && (
          <p class={`my-8 ${fieldError}`} role="alert">
            {t.submit.outdated}
          </p>
        )}
        {/* A later attempt brought another form: the page shows it only after a reload. */}
        {formChanged && (
          <p class={`my-8 ${fieldError}`} role="alert">
            {t.submit.formChanged}
          </p>
        )}

        {/* One polite region that stays mounted, so the form's arrival is announced without moving focus.
            A later connection problem leaves its text alone. */}
        <p
          class={form || blocked || troubled ? "sr-only" : "mt-8 mb-0 text-muted-foreground"}
          role="status"
        >
          {blocked || (troubled && !form)
            ? ""
            : form
              ? t.submit.formReady
              : t.submit.status.waiting}
        </p>
        {!form && !blocked && !troubled && (
          // Where the form will be, shaped like the drop box. Nothing to read.
          <div
            class="mt-6 h-64 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none"
            aria-hidden="true"
          />
        )}

        {/* Kept once shown, so a later outdated page doesn't wipe what was filled in. */}
        {form && fillable && (
          <>
            {requester && (
              <p class={`${stepLabel} wrap-anywhere`}>
                <span>{t.submit.from(requester)}</span>
                <span aria-hidden="true"> · </span>
                <span>{t.receive.notVerified}</span>
              </p>
            )}
            {group && <p class={hint}>{t.submit.groupNote}</p>}
            {loneFile ? (
              <FileBox
                label={loneFile.label}
                file={file}
                locked={submitted}
                error={fileError}
                onChange={onFileChange}
              />
            ) : (
              <FormFill
                fields={form}
                id={id}
                disabled={submitted}
                group={group}
                onFill={(items) => prepare(items ?? [], form.length === 1)}
              />
            )}
            <div class={`mt-6 ${field}`}>
              <Label htmlFor={id("from")}>
                {t.send.fromLabel}{" "}
                <span class="font-normal text-muted-foreground">{t.send.optional}</span>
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
                disabled={submitted}
                aria-invalid={fromError ? "true" : "false"}
                aria-describedby={
                  fromError ? `${id("from-error")} ${id("from-hint")}` : id("from-hint")
                }
              />
              {fromError && (
                <p id={id("from-error")} class={fieldError}>
                  {t.send.fromError[fromError]}
                </p>
              )}
              <p id={id("from-hint")} class={`m-0 ${hint}`}>
                {t.submit.fromHint}
              </p>
            </div>
            <Button
              type="button"
              className="mt-4"
              disabled={!file || submitted || outdated || formChanged}
              onClick={onSubmit}
            >
              {t.submit.submit}
            </Button>
            {/* One line that is always there, so its text doesn't move the page. */}
            <p class={`mt-2 mb-0 min-h-[1lh] ${hint}`}>
              {fileStatus === "failed" ? (
                <span class="text-destructive" role="alert">
                  {t.send.readFailed}
                </span>
              ) : (
                <span role="status">
                  {fileStatus === "preparing"
                    ? t.send.preparing
                    : submitted && !delivered
                      ? t.submit.locked
                      : ""}
                </span>
              )}
            </p>
          </>
        )}
        {/* One place in the tree, before the form and under Submit after it, so its live region
            survives the form's arrival. Step 2 shows a problem after Submit. */}
        <SubmitNotice recipient={submitted || blocked ? undefined : recipient} onAllow={onAllow} />
        {form && fillable && (
          <>
            {/* The requester may paste the fingerprint before the reply (0121), so it shows from now. */}
            {/* Not when step 1 says to reload, which makes a new key. */}
            {!submitted && !blocked && <KeyCheck fingerprint={fingerprint} number={number} />}
            {scriptable && (
              <p class={hint}>
                {t.submit.script}{" "}
                <Link href="/how/cli" class="font-medium underline underline-offset-4">
                  fidant submit
                </Link>
                .
              </p>
            )}
          </>
        )}
      </section>

      {submitted && (
        <section
          id={id("status-step")}
          class={`mt-12 scroll-mt-16 border-t border-border pt-8 ${lastStep}`}
          aria-labelledby={id("status-heading")}
        >
          <p class={stepLabel}>{t.send.step(2, 2)}</p>
          <h2
            id={id("status-heading")}
            class="m-0 text-[1.75rem] font-bold outline-none"
            tabIndex={-1}
          >
            {t.submit.statusHeading}
          </h2>
          {/* Not once it stopped: nothing goes by itself then. */}
          {recipient?.locked ? <div class="h-4" /> : <p class={lede}>{t.submit.statusLede}</p>}
          <SubmissionCard
            recipient={recipient}
            size={fileSize}
            fingerprint={fingerprint}
            number={number}
            onAllow={onAllow}
            onRemove={onRemove}
          />
        </section>
      )}

      <PageBar
        main={
          delivered
            ? t.submit.bar.done
            : unfinished
              ? t.submit.bar.sending
              : submitted
                ? `${t.send.step(2, 2)}: ${t.submit.statusHeading}`
                : `${t.send.step(1, 2)}: ${t.submit.title}`
        }
        sub={delivered ? t.send.closeTab : unfinished ? t.send.keepOpen : undefined}
        done={delivered}
        waiting={unfinished}
        progress={
          delivered
            ? 1
            : recipient?.status === "receiving" && fileSize > 0
              ? Math.min(recipient.bytesSent / fileSize, 1)
              : 0
        }
        traces={traces}
        facts={
          file && single?.kind !== "text"
            ? [
                ...(sentFiles.length === going.length
                  ? [[t.common.size, t.format.bytes(file.size)] as const]
                  : []),
                [t.common.type, file.type || t.common.typeMissing],
                ["SHA-256", hash.status === "ready" ? <code>{hash.hex}</code> : t.send.hashPending],
              ]
            : []
        }
        visible={shown}
        notifyId={id("notify")}
        canAskToNotify={canAskToNotify}
        notifyAnswer={notifyAnswer}
        onNotify={async () => {
          const permission = await askToNotify();
          if (permission !== "default") {
            setCanAskToNotify(false);
            setNotifyAnswer(permission === "granted" ? "on" : "blocked");
          }
        }}
      />
    </Page>
  );
}

/** A lone file field: a drop box, and the file once one is chosen. */
function FileBox({
  label,
  file,
  locked,
  error,
  onChange,
}: {
  label: string;
  file: FileSource | undefined;
  locked: boolean;
  error: ErrorOf<"fileError">;
  onChange(event: Event): void;
}) {
  const { t, lang } = useI18n();
  return (
    <div class="my-8">
      <Label htmlFor={id("file")}>{label}</Label>
      <div
        class={`relative mt-2 flex flex-col justify-center rounded-2xl border-2 ${file ? "border-solid" : "border-dashed"} border-border bg-card ${locked ? "" : "transition-colors focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-primary hover:border-foreground/40 hover:bg-muted/40"}`}
      >
        {!locked && (
          // Over the whole box, so it takes every click and drop.
          <input
            id={id("file")}
            type="file"
            required
            class="absolute inset-0 size-full cursor-pointer opacity-0"
            onChange={onChange}
            aria-invalid={error ? "true" : "false"}
            aria-describedby={error ? id("file-error") : undefined}
          />
        )}
        {file ? (
          <div class="flex items-center gap-3 px-4 py-4">
            <Icon name="file" class="size-8 flex-none text-muted-foreground" />
            <span class="min-w-0 flex-1">
              <span class="block font-semibold wrap-anywhere">{file.name}</span>
              <span class="block text-muted-foreground">{formatBytes(file.size, lang)}</span>
            </span>
            {!locked && (
              <span class="font-medium underline underline-offset-4">{t.send.change}</span>
            )}
          </div>
        ) : (
          <label
            for={id("file")}
            class="flex flex-col items-center gap-3 px-4 py-10 text-center text-muted-foreground sm:py-14 lg:py-20"
          >
            <span class="inline-flex size-14 items-center justify-center rounded-xl bg-muted text-foreground">
              <Icon name="file" class="size-7" />
            </span>
            <span>
              <strong class="text-foreground">{t.send.chooseFile}</strong> {t.send.orDrop}
            </span>
          </label>
        )}
      </div>
      <p class="sr-only" role="status">
        {file && t.send.fileChosen(file.name, formatBytes(file.size, lang))}
      </p>
      {error && (
        <p id={id("file-error")} class={`mt-2 ${fieldError}`}>
          {t.send.fileError[error]}
        </p>
      )}
    </div>
  );
}
