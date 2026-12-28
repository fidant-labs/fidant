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
// with every capability, and useSender (lib/use-sender.ts, shared with the send page) runs it,
// its ask alerts and the trace log. usePrepared (lib/use-prepared.ts, shared the same way) bundles and
// hashes what goes. The page owns what a person sees and does.
//
// With "Verification" on Safety number, the controller sends nothing of the answer until the submitter
// said in the dialog that the requester sees the same number (number-check.ts, decision 0127).
//
// What is filled in, its file names and the keys stay in this tab and go to the requester's page
// encrypted. The server gets only the link ID, attempt IDs, opaque sealed signals, refusal reasons,
// connection paths and the relay choice.

import { MAX_GROUP_FILES_BYTES } from "@fidant/transfer/bundle";
import { type Field, MAX_FIELDS, sameFields, singleField } from "@fidant/transfer/form";
import { fileProblem } from "@fidant/transfer/frames";
import { joinRequest, parseRequestLink, type RequestTarget } from "@fidant/transfer/request";
import type { FileSource, SendPayload } from "@fidant/transfer/send-file";
import { ALL_CAPABILITIES, createSenderController } from "@fidant/transfer/sender-controller";
import {
  initialSenderState,
  LINK_CLOSED,
  type Recipient,
  SENDER_OUTDATED,
  type SenderState,
} from "@fidant/transfer/sender-state";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "#components/ui/button";
import { CheckDialog } from "../../components/CheckDialog.tsx";
import { TAKE_MS } from "../../components/CheckNumber.tsx";
import { TextLink } from "../../components/Link.tsx";
import { type LinkKind, LinkKindToggle } from "../../components/LinkKindToggle.tsx";
import { LostServer } from "../../components/LostServer.tsx";
import { Page } from "../../components/layout.tsx";
import { NameField } from "../../components/NameField.tsx";
import { useNotifyMe } from "../../components/NotifyMe.tsx";
import { fileFacts, PageBar, SmallWindowStatus } from "../../components/PageBar.tsx";
import { Step, StepActions } from "../../components/step.tsx";
import { FieldError, Hint, Problem, StepLabel } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import type { TransferStatus } from "../../lib/favicon.ts";
import { share } from "../../lib/format.ts";
import { fromProblem } from "../../lib/from-problem.ts";
import { keepOpen } from "../../lib/keep-open.ts";
import { glideTo } from "../../lib/navigate.ts";
import { armSound, beep, notify } from "../../lib/notify.ts";
import { useLeaveWarning } from "../../lib/use-leave-warning.ts";
import { type Hash, usePrepared } from "../../lib/use-prepared.ts";
import { useSender } from "../../lib/use-sender.ts";
import type { ErrorOf } from "../send/SendPage.tsx";
import { FileBox, FormFill } from "./FormFill.tsx";
import type { LostFiles } from "./form-fill.ts";
import { holdOf, type NumberAnswer } from "./number-check.ts";
import {
  CHECK_ID,
  KeyCheck,
  SubmissionCard,
  SubmitNotice,
  WaitingHint,
} from "./SubmissionCard.tsx";
import { problemOf } from "./submit-status.ts";

/** The answer to the form, and whether it waits for the safety number: Submit resolves it, and every attempt awaits it. */
const answer = () => Promise.withResolvers<{ payload: SendPayload; check: boolean }>();

/** The controller's name for its one link. Never shown or sent. */
const LINK_NAME = "request";

/** Beside a kept send page, whose elements have the same names. */
const id = (name: string) => `submit-${name}`;
const focusTitle = () => document.getElementById(id("title"))?.focus();

/** A state the dev panel (src/dev) puts the page in. While one is set the page connects to nothing. */
export type SubmitPreview = {
  /** The form the requester's page sent, none yet when left out. */
  form?: Field[];
  /** The requester's name, none when left out. */
  requester?: string;
  group?: boolean;
  file?: FileSource;
  hash?: Hash;
  fileError?: ErrorOf<"fileError">;
  sender?: SenderState;
  number?: string | null;
  verify?: LinkKind;
  numberAnswer?: NumberAnswer;
  matched?: string;
  groupRefused?: boolean;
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
  // A yes to our relay lasts until delivery or Remove (0036), also while a group's page has let go of the link.
  const relayRef = useRef(false);
  const [submitted, setSubmitted] = useState(false);
  const submittedRef = useRef(false);
  // Every attempt gets the same answer, built and hashed once, so a drop resumes.
  const answerRef = useRef(answer());
  const [submittedSizes] = useState(() => new Set<number>());
  const {
    file: bundle,
    going,
    sentFiles,
    fileSize,
    hash,
    preparedRef,
    prepare,
    showPrepared,
  } = usePrepared(submittedSizes);
  // What goes: the only item, or the bundle of several.
  const file = going.length === 1 ? going[0] : bundle;
  const [fileError, setFileError] = useState<ErrorOf<"fileError">>("");
  const [lost, setLost] = useState<LostFiles>(new Map());
  const [from, setFrom] = useState("");
  const [fromError, setFromError] = useState<ErrorOf<"fromError">>("");
  const [fingerprint, setFingerprint] = useState<string | undefined>(undefined);
  // The open connection's safety number: on screen only, gone with its connection. null: none shows
  // any more for this link (decision 0228).
  const [number, setNumber] = useState<string | null | undefined>(undefined);
  const [withheld, setWithheld] = useState(false);

  // The form asks to show the number (decision 0120).
  const [numberAsked, setNumberAsked] = useState(false);
  const [verify, setVerify] = useState<LinkKind>("plain");
  const verifyTouched = useRef(false);
  // The number the submitter said matches: that holds for the link, whatever number comes later.
  const [matched, setMatched] = useState<string | undefined>(undefined);
  const [numberAnswer, setNumberAnswer] = useState<NumberAnswer | undefined>(undefined);
  // Submit was pressed with Safety number on a group's request, which has none (0127 point 8).
  const [groupRefused, setGroupRefused] = useState(false);

  // Mutable state used from network callbacks, outside render.
  // The job key pair, made once for the request link: the requester's page pins the first key it
  // sees, so a Remove and a new Submit offer the same one.
  const targetRef = useRef<Promise<RequestTarget> | undefined>(undefined);

  // A broken link opens no socket: there is nothing to submit to.
  const live = !preview && !!requestLink;
  const { sender, senderRef, showSender, controllerRef, lostServer, setLostServer, traces, trace } =
    useSender({
      live,
      connect: (wired) =>
        createSenderController({
          ...wired,
          capabilities: ALL_CAPABILITIES,
          // What a request sends comes from `onForm`.
          payload: () => undefined,
          onForm: async (linkId, fields, _signal, isGroup, name, check) => {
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
            setNumberAsked(check.asked);
            // The form can turn the check on, never off, and only until the submitter chose.
            if (check.asked && !verifyTouched.current && !submittedRef.current) {
              setVerify("check");
            }
            if (isGroup && !submittedRef.current) {
              // A group's page lets go of the link while its user fills in the form, so others can
              // submit meanwhile; Submit hosts it again with the same key pair (0108 point 5).
              relayRef.current = senderRef.current.recipients[0]?.relay === true;
              controllerRef.current?.remove(linkId);
              // A used-up link comes back locked, so the page shows it (nothing is hosted).
              if (controllerRef.current?.usedUp(linkId)) {
                void hostHere();
              }
              throw new Error("a group's request is hosted again at Submit");
            }
            const answered = await answerRef.current.promise;
            if (answered.check) {
              setMatched(await check.matched());
            }
            return answered.payload;
          },
        }),
      onDelivered: () => {
        const fields = formRef.current ?? [];
        const files = fields.filter((field) => field.kind === "file").length;
        trace({ t: "delivered", files, secrets: fields.length - files });
        // A group's page lets go of the link once delivered, so a late join isn't refused `used`
        // by it (0108 point 5). Its card stays delivered.
        if (groupRef.current) {
          void controllerRef.current?.close();
        }
        // Only fixed text: the system keeps a notification outside the page.
        notify(t.submit.bar.done, `${t.submit.status.delivered}. ${t.send.closeTab}.`);
      },
      onEvent: (event) => {
        if (event.type === "connection-closed") {
          setNumber(undefined);
        } else if (event.type === "check-number") {
          setNumber(event.number);
        } else if (event.type === "number-withheld") {
          setNumber(null);
        }
      },
      ask: { title: t.submit.askTitle, body: t.send.askBody },
    });

  // A lone file field has a drop box of its own; FormFill fills every other form.
  const single = form && singleField(form);
  const loneFile = single?.kind === "file" ? single : undefined;
  const fillable = form !== undefined && form.length <= MAX_FIELDS;
  // A script pipes in one text at most (0129), and gives the files and picks as arguments (0130).
  const scriptable = fillable && form.filter((f) => f.kind === "text").length <= 1;

  const recipient: Recipient | undefined = sender.recipients[0];
  const delivered = submitted && recipient?.status === "delivered";
  const usedUp = !!recipient?.locked && !!controllerRef.current?.usedUp(recipient.linkId);
  // Locked once the requester's page stopped it (decision 0125): nothing goes until Remove and a new Submit, except after a used-up link (0157), which only a reload frees.
  const unfinished = submitted && !delivered && !recipient?.locked;
  // Closing the tab cuts the submission off, so ask first from Submit until it has arrived or stopped.
  useLeaveWarning(live && unfinished);
  // The requester's page is newer, and its form has a kind this page doesn't know or too many
  // fields (decisions 0107 and 0109).
  const outdated = recipient?.error === SENDER_OUTDATED || (form !== undefined && !fillable);
  const asking = recipient?.ask !== undefined ? recipient.linkId : undefined;
  const hold = holdOf({
    submitted,
    check: verify === "check",
    matched: matched !== undefined,
    number: number ?? undefined,
    answer: numberAnswer,
  });
  const asksNumber = hold && !hold.comparable ? number : undefined;
  // Pressed Submit and left the page: the number may come later. Only fixed text, never the number.
  useEffect(() => {
    if (preview || !asksNumber || (shown && document.hasFocus())) {
      return;
    }
    beep(1);
    return notify(t.submit.askTitle, t.submit.check.held);
  }, [asksNumber]);
  // The requester's page takes an answer it continues within TAKE_MS, and then needs no number.
  const needless = number !== null || recipient?.status !== "offered";
  useEffect(() => {
    setWithheld(false);
    if (needless) {
      return;
    }
    const timer = setTimeout(setWithheld, TAKE_MS, true);
    return () => clearTimeout(timer);
  }, [needless]);
  const shownNumber =
    numberAsked || verify === "check" ? (number ?? (withheld ? null : undefined)) : undefined;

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
    if (controllerRef.current?.add(LINK_NAME, { request: target, relay: relayRef.current })) {
      setFingerprint(target.fingerprint);
    }
  };

  // After useSender's own effect, so the controller is there, and before its socket opens, so these
  // two traces come first.
  useEffect(() => {
    if (!live) {
      return;
    }
    // The address holds the requester's public key and the link ID.
    trace({ t: "address-bar", request: true });
    trace({ t: "page-loaded", link: requestLink.linkId });
    void hostHere();
  }, [live]);

  useEffect(() => {
    if (!preview) {
      return;
    }
    showSender(preview.sender ?? initialSenderState);
    formRef.current = preview.form;
    setForm(preview.form);
    setRequester(preview.requester ?? "");
    groupRef.current = preview.group ?? false;
    setGroup(groupRef.current);
    setFormChanged(preview.formChanged ?? false);
    submittedRef.current = preview.submitted ?? false;
    setSubmitted(submittedRef.current);
    showPrepared(preview.file, preview.hash);
    setFileError(preview.fileError ?? "");
    setFingerprint("q3J9xT2mVb7LkP0sWd4HfA");
    setNumber(preview.number);
    setMatched(preview.matched);
    setVerify(preview.verify ?? "plain");
    setNumberAnswer(preview.numberAnswer);
    setGroupRefused(preview.groupRefused ?? false);
    setLostServer(preview.lostServer ?? false);
    setBroken(preview.broken ?? false);
  }, [preview]);

  const status: TransferStatus = unfinished ? "active" : delivered ? "done" : "idle";
  useEffect(() => {
    onStatus(status);
    return () => onStatus("idle");
  }, [onStatus, status]);
  const notifyMe = useNotifyMe(id("notify"), submitted);

  const onFileChange = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const picked = input.files?.[0];
    const problem = !picked
      ? ""
      : fileProblem(picked) ||
        // A group request's one file (decision 0116, point 5).
        (groupRef.current && picked.size > MAX_GROUP_FILES_BYTES ? "groupTooBig" : "");
    setFileError(problem);
    prepare(picked && !problem ? [picked] : [], false, (file) => loseFile(file, "file"));
    if (problem) {
      input.value = "";
    } else if (picked) {
      // The next control of this step.
      requestAnimationFrame(() => document.getElementById(id("from"))?.focus());
    }
  };

  const onSubmit = () => {
    const payload = preparedRef.current;
    if (!payload) {
      return;
    }
    const name = from.trim();
    const problem = fromProblem(name, [file]);
    setFromError(problem);
    if (problem) {
      document.getElementById(id("from"))?.focus();
      return;
    }
    if (groupRef.current && verify === "check") {
      setGroupRefused(true);
      return;
    }
    // A click or a key press: from here on the page may beep when the request needs an answer.
    armSound();
    submittedRef.current = true;
    setSubmitted(true);
    submittedSizes.add(payload.file.size);
    answerRef.current.resolve({
      payload: { ...payload, from: name },
      check: verify === "check",
    });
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

  /**
   * The file chosen in field `name` can't be read any more (decision 0220). The page takes only it
   * out of the form, stops the submission if there is one, as Remove does, and asks for it again.
   */
  const loseFile = (file: FileSource, name: string) => {
    const stops = submittedRef.current;
    const [link] = senderRef.current.recipients;
    const focused = document.activeElement;
    if (stops) {
      unlock();
    }
    // A link that is used up, which it can be only now, takes no new submission, and the notice at
    // Submit says to reload.
    const again = stops && !(link && controllerRef.current?.usedUp(link.linkId));
    const problem = again ? "pickedLostSubmitted" : "pickedLostField";
    prepare([], false);
    setLost((before) => new Map(before).set(file, problem));
    setFileError(problem);
    requestAnimationFrame(() => {
      const input = document.getElementById(id(name));
      if (input instanceof HTMLInputElement) {
        // Or choosing the same file again would be no change.
        input.value = "";
        if (
          !focused?.isConnected ||
          focused.matches(":disabled") ||
          (stops && focused === document.body)
        ) {
          input.focus();
        }
      }
    });
  };

  // Unlocks step 1 to change what is submitted, and hosts again with a new answer to wait for,
  // except for a group, whose page holds the link only from Submit (0108 point 5).
  const unlock = () => {
    const [link] = senderRef.current.recipients;
    if (link) {
      controllerRef.current?.remove(link.linkId);
    }
    submittedRef.current = false;
    setSubmitted(false);
    relayRef.current = false;
    answerRef.current = answer();
    if (!groupRef.current || (link && controllerRef.current?.usedUp(link.linkId))) {
      void hostHere();
    }
  };

  const onRemove = () => {
    unlock();
    requestAnimationFrame(focusTitle);
  };

  const onCheck = (_id: string, same: boolean, compared: string) => {
    if (same) {
      // The controller takes it only for the open connection's number, and `onForm` then goes on.
      if (recipient) {
        controllerRef.current?.confirm(recipient.linkId, true, compared);
      }
    } else {
      setNumberAnswer({ number: compared, said: "differs" });
    }
  };

  const onAllow = () => {
    if (!asking) {
      return;
    }
    controllerRef.current?.allow(asking);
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
  const troubled = problemOf(recipient, t.submit, usedUp) !== undefined;
  const barMain = delivered
    ? t.submit.bar.done
    : unfinished
      ? hold
        ? hold.differs
          ? t.submit.check.bar.differs
          : number
            ? t.receive.bar.check
            : t.submit.check.bar.waiting
        : t.submit.bar.sending
      : submitted
        ? `${t.send.step(2, 2)}: ${t.submit.statusHeading}`
        : `${t.send.step(1, 2)}: ${t.submit.title}`;
  const barSub = delivered ? t.send.closeTab : unfinished ? keepOpen(t) : undefined;

  return (
    <Page full banner={lostServer && <LostServer shown={shown}>{t.submit.lostServer}</LostServer>}>
      <Step
        n={1}
        of={2}
        heading={t.submit.title}
        headingId={id("title")}
        // Takes focus after Remove.
        headingProps={{ tabIndex: -1 }}
        lede={t.submit.lede}
      >
        {outdated && (
          <FieldError class="my-8" role="alert">
            {t.submit.outdated}
          </FieldError>
        )}
        {/* A later attempt brought another form: the page shows it only after a reload. */}
        {formChanged && (
          <FieldError class="my-8" role="alert">
            {t.submit.formChanged}
          </FieldError>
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
          <>
            <WaitingHint />
            {/* Where the form will be, shaped like the drop box. Nothing to read. */}
            <div
              class="mt-6 h-64 animate-pulse rounded-xl bg-muted motion-reduce:animate-none"
              aria-hidden="true"
            />
          </>
        )}

        {/* Kept once shown, so a later outdated page doesn't wipe what was filled in. */}
        {form && fillable && (
          <>
            {requester && (
              <StepLabel class="wrap-anywhere">
                <span>{t.submit.from(requester)}</span>
                <span aria-hidden="true"> · </span>
                <span>{t.receive.notVerified}</span>
              </StepLabel>
            )}
            {group && <Hint>{t.submit.groupNote}</Hint>}
            {loneFile ? (
              <FileBox
                id={id}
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
                lost={lost}
                // A form of one text or choice is padded, so its size doesn't show which it is.
                onFill={(items = []) =>
                  prepare(items, form.length === 1, (file) =>
                    loseFile(file, `field-${items.indexOf(file as File)}`),
                  )
                }
              />
            )}
            <NameField
              id={id("from")}
              class="mt-6"
              value={from}
              error={fromError && t.send.fromError[fromError]}
              hint={t.submit.fromHint}
              locked={submitted}
              onInput={(value) => {
                setFrom(value);
                setFromError("");
              }}
            />
            {/* Beside Submit, also on a group's form: a swapped link can claim to be a group's. */}
            <LinkKindToggle
              name={id("verify")}
              value={verify}
              hintId={id("verify-hint")}
              disabled={submitted}
              class="mt-6"
              onChange={(kind) => {
                verifyTouched.current = true;
                setVerify(kind);
                setGroupRefused(false);
              }}
            />
            <Hint id={id("verify-hint")} class="mt-2 mb-0">
              {verify === "check" ? t.submit.check.hint : t.submit.check.linkHint}
            </Hint>
            <StepActions>
              <Button
                disabled={
                  !file ||
                  fileStatus === "failed" ||
                  submitted ||
                  outdated ||
                  formChanged ||
                  recipient?.locked
                }
                onClick={onSubmit}
              >
                {t.submit.submit}
              </Button>
            </StepActions>
            {groupRefused && (
              <FieldError class="mt-3" role="alert">
                {t.submit.check.group}
              </FieldError>
            )}
            {/* One line that is always there, so its text doesn't move the page. */}
            <Hint class="mt-2 mb-0 min-h-[1lh]">
              {fileStatus === "failed" ? (
                <span class="text-destructive" role="alert">
                  {t.send.readFailed}
                </span>
              ) : (
                <span role="status">
                  {fileStatus === "preparing"
                    ? t.send.preparing
                    : submitted && !delivered && !usedUp && recipient?.error !== LINK_CLOSED
                      ? t.submit.locked
                      : ""}
                </span>
              )}
            </Hint>
          </>
        )}
        {/* One place in the tree, before the form and under Submit after it, so its live region
            survives the form's arrival. Step 2 shows a problem after Submit. */}
        <SubmitNotice
          recipient={submitted || blocked ? undefined : recipient}
          usedUp={usedUp}
          differed={!submitted && usedUp && numberAnswer?.said === "differs"}
          onAllow={onAllow}
          passFocus={focusTitle}
        />
        {form && fillable && (
          <>
            {/* The requester may paste the fingerprint before the reply (0121), so it shows from now. */}
            {/* Not when step 1 says to reload, which makes a new key: after a used-up link too. */}
            {!submitted && !blocked && !usedUp && (
              <KeyCheck
                fingerprint={fingerprint}
                number={shownNumber}
                matched={matched}
                check={verify === "check"}
              />
            )}
            {scriptable && (
              <Hint>
                {t.submit.script} <TextLink href="/how/cli">fidant submit</TextLink>.
              </Hint>
            )}
          </>
        )}
      </Step>

      {submitted && (
        <Step
          id={id("status-step")}
          n={2}
          of={2}
          heading={t.submit.statusHeading}
          headingId={id("status-heading")}
          headingProps={{ tabIndex: -1 }}
          // Not once it stopped: nothing goes by itself then.
          lede={
            recipient?.locked
              ? undefined
              : hold?.differs
                ? t.submit.check.differedLede
                : hold
                  ? t.submit.check.statusLede
                  : t.submit.statusLede
          }
          last
        >
          {recipient?.locked && <div class="h-4" />}
          {barSub && <SmallWindowStatus>{`${barMain}. ${barSub}.`}</SmallWindowStatus>}
          <SubmissionCard
            recipient={recipient}
            usedUp={usedUp}
            size={fileSize}
            fingerprint={fingerprint}
            number={shownNumber}
            matched={matched}
            check={verify === "check"}
            hold={hold}
            onCompare={() => setNumberAnswer(undefined)}
            onAllow={onAllow}
            onRemove={onRemove}
          />
        </Step>
      )}

      <CheckDialog
        items={hold && number ? [{ id: CHECK_ID, name: "", number, later: hold.comparable }] : []}
        onAnswer={onCheck}
        onLater={() => number && setNumberAnswer({ number, said: "later" })}
        visible={shown}
        texts={{
          titleFor: () => t.receive.bar.check,
          ask: () => t.submit.check.ask,
          tip: t.submit.check.tip,
          matches: t.send.check.matches,
          differs: t.send.check.differs,
          matchesFor: () => t.send.check.matches,
          differsFor: () => t.send.check.differs,
          later: t.send.check.later,
        }}
      />

      <PageBar
        main={barMain}
        sub={barSub}
        done={delivered}
        waiting={unfinished}
        progress={
          delivered
            ? 1
            : recipient?.status === "receiving"
              ? share(recipient.bytesSent, fileSize)
              : 0
        }
        traces={[{ log: traces }]}
        facts={
          file && single?.kind !== "text"
            ? fileFacts(t, file, sentFiles.length === going.length, hash)
            : []
        }
        visible={shown}
        notifyMe={notifyMe}
      />
    </Page>
  );
}
