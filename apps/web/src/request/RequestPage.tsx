// The Request a file page (decisions 0063 and 0074), in the send page's three steps (FID-775): it
// makes a request, shows its link in a card, and waits on it for a sender with the receive page,
// which it holds in that card.
//
// - Step 1 is the form (FormBuilder, decision 0107): the fields the request asks for. Step 2 picks
//   who submits and a name that never leaves the page (Person n or Group n when left empty); its
//   Continue locks both and makes the request, so never during prerender: a fresh link ID and a
//   non-extractable ECDH key pair, whose public key is the link's fragment. The link holds no
//   secret, and the fields aren't in it: they stay with the request. It lives only in this tab's
//   memory, so closing or reloading the tab ends it, and the page asks before the tab goes while
//   the request is unused.
// - Step 3's card shows the link as text with a Copy button, not as a link: following it would leave this page
//   and lose the request.
// - The page owns the pin (@fidant/transfer/request-pin, decision 0107): the sender key of the pairing in
//   which the recipient first presses Download, Show or Receive is the only one it pairs with from
//   then on, across rejoins and takeovers; any other is refused unanswered, until the recipient asks
//   to wait for a new sender, which clears it. Before that, every pairing's key is taken. The pin
//   lives only in memory.
// - The optional fingerprint field compares what the recipient pastes with the fingerprint of the
//   current sender's key, the pinned one once there is a pin, and while it is typed but isn't the
//   whole right one, Download and Show stay off.
// - Once the file or text has arrived, the request is used: the receive page closes its socket and
//   never joins again, and this page offers a new request, with new keys, a new link and a new
//   receive page.
// - A group request (decision 0108) has no pin and no fingerprint field: the receive page takes
//   each text submission without a click and parks again, and this page lists the submissions as
//   plain text, each sender's name marked as not verified. Stop, which asks first, or the
//   MAX_SUBMISSIONS-th submission, unmounts the receive page, which closes its socket for good,
//   and the page offers a new request. It asks before the tab goes while it collects; the submissions live only in this
//   tab's memory.
//
// The request link and the sender's key are never logged or sent anywhere by this page; the
// receive page joins with the link ID only.

import type { Field, Form } from "@fidant/transfer/form";
import { webRtcAvailable } from "@fidant/transfer/peer";
import { createRequest, keyFingerprint, type Request } from "@fidant/transfer/request";
import { fingerprintResult, holdsFile, takesSender } from "@fidant/transfer/request-pin";
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { Button } from "#components/ui/button";
import { Card, CardContent } from "#components/ui/card";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { useI18n } from "../i18n/I18n.tsx";
import type { TransferStatus } from "../lib/favicon.ts";
import {
  ReceivePage,
  type ReceivePreview,
  type ReceiveRequest,
  type Submission,
} from "../receive/ReceivePage.tsx";
import { field, glideTo, lede, Page, Problem, SwapLabel, subHeading, useCopyNote } from "../ui.tsx";
import { type BuilderPreview, type Draft, FormBuilder } from "./FormBuilder.tsx";

const caption = "text-[0.9rem] text-muted-foreground";
// ponytail: copies of the send page's step classes (SendPage.tsx); share them in ui.tsx if a third page needs them.
const stepLabel = "m-0 mb-1 text-[0.85rem] font-medium text-muted-foreground";
const stepSection = "mt-12 scroll-mt-16 border-t border-border pt-8";
const stepHeading = "m-0 text-[1.75rem] font-bold";
/** The last step's height on the send page, so the two pages end alike. */
const lastStep = "min-h-[calc(100dvh-4rem)]";
/** The emerald of a match, at 4.5:1 or more on the page in both themes, as the receive page's done line. */
const matchColor = "text-emerald-700 dark:text-emerald-400";

/** The dev panel's request: a fixed example link, with no keys, that never joins. */
const PREVIEW_REQUEST: Request = {
  linkId: "preview",
  keys: {} as CryptoKeyPair,
  publicKey: "",
  url: `https://fidant.se/s/preview#${"B".repeat(87)}`,
};
const PREVIEW_FIELDS: Field[] = [{ kind: "file", label: "Annual report" }];

/**
 * A state the dev panel (src/dev) puts the page in: the receive page's, plus the page's own. Left
 * out, a field takes the default: a locked one-file form for one person, nothing typed.
 */
export type RequestPreview = ReceivePreview & {
  /** Step 1 still open with these fields, and no link yet. */
  building?: BuilderPreview;
  fields?: Field[];
  group?: boolean;
  submissions?: Submission[];
  stopped?: boolean;
  confirming?: boolean;
  /** The fingerprint typed into the field, and the current sender's. */
  typed?: string;
  sender?: string;
};

/** A request and the form it asks for, which travels only over the channel, never in the link. */
type Made = Request & Form & { name: string };

/** A group request stops collecting at this many submissions (decision 0108 point 3). */
const MAX_SUBMISSIONS = 100;

export function RequestPage({
  onStatus,
  shown,
  preview,
}: {
  /**
   * "active" from the moment the page holds a request until its file or text has arrived, waiting
   * included, since closing the tab loses the request; "done" once it has arrived.
   */
  onStatus(status: TransferStatus): void;
  /** False while another page is showing and this one is kept hidden. */
  shown: boolean;
  /** The page's state under an example link that makes no request. Only the dev panel (src/dev) passes it. */
  preview?: RequestPreview | undefined;
}) {
  const { t } = useI18n();
  const a = t.request;
  const id = useId();
  // Counts requests, so a new one remounts the receive page and a late one is dropped.
  const [count, setCount] = useState(0);
  // The form, from step 2's Continue on; the request follows once its keys are made.
  const [form, setForm] = useState<Form | undefined>(undefined);
  // Step 1's fields as they would go; Continue opens step 2, which picks who submits (decision 0108).
  const [draft, setDraft] = useState<Draft>({ fields: [], why: "needField" });
  const [continued, setContinued] = useState(false);
  const [pick, setPick] = useState(false);
  // The request's name, only ever on this page; left empty, it is the placeholder: the next
  // Person n or Group n, counted per kind over this tab's requests.
  const [name, setName] = useState("");
  const madeCount = useRef({ person: 0, group: 0 });
  const defaultName = (group: boolean) =>
    a.form.defaultName(group, madeCount.current[group ? "group" : "person"] + 1);
  // A group request's submissions, in the order they came, and whether it stopped collecting.
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [stopped, setStopped] = useState(false);
  // Stop collecting asks first, inline, since it can't be undone.
  const [confirming, setConfirming] = useState(false);
  const [made, setMade] = useState<Made | undefined>(undefined);
  const generation = useRef(0);
  const [blocked, setBlocked] = useState(false);
  const [status, setStatus] = useState<TransferStatus>("idle");
  const pinned = useRef<string | undefined>(undefined);
  const [senderKey, setSenderKey] = useState<string | undefined>(undefined);
  // Keyed to the sender key it was computed from, so a fingerprint never outlives its key.
  const [computed, setComputed] = useState<{ key: string; fingerprint: string } | undefined>();
  const [typed, setTyped] = useState("");
  const { note, copy } = useCopyNote();
  const linkHeading = useRef<HTMLHeadingElement>(null);
  const createHeading = useRef<HTMLHeadingElement>(null);
  const formHeading = useRef<HTMLHeadingElement>(null);

  // Never during prerender, where effects don't run.
  useEffect(() => {
    // As on a receive link: a browser without WebRTC could never take the file.
    if (!preview && !webRtcAvailable()) {
      setBlocked(true);
    }
  }, []);
  // Each dev panel state replaces the page's state in place.
  useEffect(() => {
    if (!preview) {
      return;
    }
    const fields = preview.fields ?? PREVIEW_FIELDS;
    const group = preview.group ?? false;
    setForm(preview.building ? undefined : { fields, group });
    setContinued(preview.building?.continued ?? !preview.building);
    setPick(preview.building?.group ?? group);
    setMade(
      preview.building
        ? undefined
        : { ...PREVIEW_REQUEST, fields, group, name: defaultName(group) },
    );
    setSubmissions(preview.submissions ?? []);
    setStopped(preview.stopped ?? false);
    setConfirming(preview.confirming ?? false);
    setTyped(preview.typed ?? "");
    setSenderKey(preview.sender && "preview");
    setComputed(preview.sender ? { key: "preview", fingerprint: preview.sender } : undefined);
  }, [preview]);

  const create = (fields: Field[], group: boolean) => {
    const named = name.trim() || defaultName(group);
    madeCount.current[group ? "group" : "person"]++;
    setForm({ fields, group });
    const at = generation.current;
    createRequest(location.origin).then(
      (request) => at === generation.current && setMade({ ...request, fields, group, name: named }),
      () => at === generation.current && setBlocked(true),
    );
  };

  // A dev panel state from step 1 or 2 has no receive view: once step 2's Continue is pressed there, the
  // receive page waits, as live.
  const receivePreview = useMemo(
    () =>
      preview &&
      (preview.view ? preview : { ...preview, view: { s: "connecting", waiting: true } as const }),
    [preview],
  );

  // The receive page starts with the request it was mounted with, so it must not change under it:
  // the pin is a ref and the rest are state setters, which never change.
  const request = useMemo<ReceiveRequest | undefined>(() => {
    if (!made) {
      return undefined;
    }
    const base = { linkId: made.linkId, keys: made.keys, fields: made.fields };
    const at = generation.current;
    // Counts the submissions where the receive page's callback can read it at once, to say whether
    // to wait on. Each request gets its own.
    let received = 0;
    return made.group
      ? {
          ...base,
          // No pin across submissions: each sender's key holds only for its own pairing. One that
          // lands after Stop still counts, but never under a new request.
          onSubmission(submission) {
            if (at !== generation.current) {
              return false;
            }
            setSubmissions((list) => [...list, submission]);
            return ++received < MAX_SUBMISSIONS;
          },
        }
      : {
          ...base,
          accept: (key) => takesSender(pinned.current, key),
          onSenderKey: setSenderKey,
          pin(key) {
            pinned.current ??= key;
          },
          unpin() {
            pinned.current = undefined;
            setSenderKey(undefined);
          },
        };
  }, [made]);

  useEffect(() => {
    if (senderKey === undefined || preview) {
      return;
    }
    let current = true;
    keyFingerprint(senderKey).then(
      (fingerprint) => current && setComputed({ key: senderKey, fingerprint }),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [senderKey]);
  const actual = computed && computed.key === senderKey ? computed.fingerprint : undefined;
  const result = fingerprintResult(typed, actual);
  // A typed fingerprint holds the file back while the sender key's own is still being computed.
  const checking = senderKey !== undefined && actual === undefined && result !== "empty";
  const holdFile = holdsFile(result) || checking;

  const group = made?.group === true;
  const latest = submissions.at(-1);
  const full = submissions.length >= MAX_SUBMISSIONS;
  // A group request is done once it stopped collecting.
  const done = group ? stopped || full : status === "done";

  // Closing or reloading the tab ends the request, so ask first until the file has arrived. The
  // receive page asks too while it waits or receives; this also covers its problem views, from
  // which the same request can still wait again.
  const holds = made !== undefined && !done && !preview;
  useEffect(() => onStatus(done ? "done" : holds ? "active" : "idle"), [onStatus, done, holds]);
  useEffect(() => {
    if (!holds) {
      return;
    }
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [holds]);

  const askAgain = () => {
    generation.current++;
    pinned.current = undefined;
    setSenderKey(undefined);
    setComputed(undefined);
    setTyped("");
    setForm(undefined);
    setContinued(false);
    setPick(false);
    setName("");
    setMade(undefined);
    setSubmissions([]);
    setStopped(false);
    setConfirming(false);
    setStatus("idle");
    setCount((n) => n + 1);
  };
  // The button that was pressed is gone: step 2's Continue, which makes the link, moves focus to
  // step 3's heading and glides there, and Request another file to the new form's.
  useEffect(() => {
    const heading = made ? linkHeading.current : count > 0 ? formHeading.current : null;
    if (heading && !preview) {
      if (made && heading.parentElement) {
        glideTo(heading.parentElement);
      }
      heading.tabIndex = -1;
      heading.focus({ preventScroll: made !== undefined });
    }
  }, [made, count]);

  // Stopping, or the last submission, removed the Stop collecting controls, which may have had
  // focus; the link's step now says the link stopped working.
  const ended = group && done;
  useEffect(() => {
    if (ended) {
      linkHeading.current?.focus();
    }
  }, [ended]);
  // The confirm takes the place of Stop collecting: focus moves to Keep collecting, and back to
  // Stop collecting when the confirm goes without stopping, once the button is drawn.
  const confirm = (shown: boolean) => {
    setConfirming(shown);
    requestAnimationFrame(() =>
      document.getElementById(`${id}-${shown ? "keep" : "stop"}`)?.focus(),
    );
  };

  if (blocked) {
    const problem = t.receive.problems.browser;
    return (
      <Page>
        <Problem title={problem.title} body={problem.body} />
      </Page>
    );
  }

  const resultText = result === "empty" || checking ? "" : a.fingerprint.results[result];
  // The send page's three steps (FID-775): what to ask for, create the link, then the link's card,
  // which holds what arrives on it.
  const step = (n: number) => t.send.step(n, 3);
  return (
    <Page tall>
      <section aria-labelledby={`${id}-title`}>
        <p class={stepLabel}>{step(1)}</p>
        <h1 id={`${id}-title`} class="mt-0">
          {a.title}
        </h1>
        <p class={lede}>{a.lede}</p>
        <h2 ref={formHeading} class="mt-0 mb-2 text-base font-semibold">
          {a.form.heading}
        </h2>
        <FormBuilder
          key={count}
          locked={form}
          group={pick}
          onChange={setDraft}
          preview={preview?.building}
        />
        {!continued && (
          <>
            <Button
              type="button"
              size="lg"
              className="mt-6"
              disabled={draft.why !== ""}
              aria-describedby={draft.why ? `${id}-why` : undefined}
              onClick={() => {
                setContinued(true);
                // The frame comes after the render that adds step 2.
                requestAnimationFrame(() => {
                  const heading = createHeading.current;
                  if (heading) {
                    glideTo(heading.parentElement ?? heading);
                    heading.tabIndex = -1;
                    heading.focus({ preventScroll: true });
                  }
                });
              }}
            >
              {t.send.continue}
            </Button>
            {/* Always there, so a screen reader announces why Continue is off. */}
            <p id={`${id}-why`} class={`mt-2 empty:sr-only ${caption}`} role="status">
              {draft.why && a.form[draft.why]}
            </p>
          </>
        )}
      </section>
      {continued && form && (
        // Step 2 once the link is made: what was picked, as step 1 shows its fields.
        <section class={stepSection} aria-labelledby={`${id}-create`}>
          <p class={stepLabel}>{step(2)}</p>
          <h2 ref={createHeading} id={`${id}-create`} class={stepHeading}>
            {a.form.createHeading}
          </h2>
          <ul class="m-0 mt-4 flex list-none flex-col gap-2 p-0">
            <li>
              <span class="text-muted-foreground">{a.form.who}:</span>{" "}
              {form.group ? a.form.whoGroup : a.form.whoOne}
            </li>
            <li class="wrap-anywhere">
              <span class="text-muted-foreground">{a.form.name}:</span>{" "}
              <span translate={false}>{made?.name ?? defaultName(form.group)}</span>
            </li>
          </ul>
        </section>
      )}
      {continued && !form && (
        <section class={`${stepSection} ${lastStep}`} aria-labelledby={`${id}-create`}>
          <p class={stepLabel}>{step(2)}</p>
          <h2 ref={createHeading} id={`${id}-create`} class={stepHeading}>
            {a.form.createHeading}
          </h2>
          <fieldset class="m-0 mt-4 border-0 p-0">
            <legend class="mb-1 p-0 font-semibold">{a.form.who}</legend>
            <div class="flex flex-wrap gap-x-6">
              {([false, true] as const).map((value) => (
                <label key={String(value)} class="flex items-center gap-2 py-2">
                  <input
                    type="radio"
                    name={`${id}-who`}
                    class="size-4 accent-primary"
                    checked={pick === value}
                    onChange={() => setPick(value)}
                  />
                  {value ? a.form.whoGroup : a.form.whoOne}
                </label>
              ))}
            </div>
          </fieldset>
          {pick && <p class={`mt-2 mb-0 ${caption}`}>{a.form.groupNote}</p>}
          <div class={`mt-6 ${field}`}>
            <Label htmlFor={`${id}-name`}>
              {a.form.name} <span class="font-normal text-muted-foreground">{t.send.optional}</span>
            </Label>
            <Input
              id={`${id}-name`}
              type="text"
              autoComplete="off"
              maxLength={100}
              placeholder={defaultName(pick)}
              value={name}
              onInput={(event) => setName(event.currentTarget.value)}
              aria-describedby={`${id}-name-hint`}
            />
            <p id={`${id}-name-hint`} class={`m-0 ${caption}`}>
              {a.form.nameHint}
            </p>
          </div>
          <Button
            type="button"
            size="lg"
            className="mt-6"
            disabled={draft.why !== ""}
            aria-describedby={draft.why ? `${id}-create-why` : undefined}
            onClick={() => draft.why === "" && create(draft.fields, pick)}
          >
            {t.send.continue}
          </Button>
          {/* Always there, so a screen reader announces why step 2's Continue turned off, as when A group is picked with a file field in the form. */}
          <p id={`${id}-create-why`} class={`mt-2 empty:sr-only ${caption}`} role="status">
            {draft.why && a.form[draft.why]}
          </p>
        </section>
      )}
      {form && (
        <section class={`${stepSection} ${lastStep}`} aria-labelledby={`${id}-link`}>
          <p class={stepLabel}>{step(3)}</p>
          {/* Described by the ended text, which a screen reader then reads when focus lands here. */}
          <h2
            ref={linkHeading}
            id={`${id}-link`}
            class={stepHeading}
            aria-describedby={done ? `${id}-ended` : undefined}
          >
            {a.linkLabel}
          </h2>
          {/* The send page's card (FID-775): the request's name, its link and Copy, and in it what
              the receive page shows, field by field. */}
          <ul class="m-0 mt-4 list-none p-0">
            <li class="min-w-0">
              <Card>
                <CardContent className="flex flex-col">
                  <p class="m-0 text-[1.05rem] font-semibold wrap-anywhere" translate={false}>
                    {made?.name ?? defaultName(form.group)}
                  </p>
                  <p class="mt-0.5 mb-0 text-[0.85rem] text-muted-foreground">
                    {form.group ? a.form.whoGroup : a.form.whoOne}
                  </p>
                  {!done && (
                    // Text, not a link: following it would leave this page and end the request.
                    <output
                      class={`mt-0.5 block font-mono text-[0.7rem] text-muted-foreground select-all ${note === "failed" ? "wrap-anywhere" : "truncate"}`}
                      aria-label={a.linkLabel}
                    >
                      {made ? made.url : a.making}
                    </output>
                  )}
                  {request && !(group && done) && (
                    <ReceivePage
                      key={count}
                      request={request}
                      holdFile={holdFile}
                      preview={receivePreview}
                      onStatus={setStatus}
                      shown={shown}
                    />
                  )}
                  {done && (
                    <p id={`${id}-ended`} class="mt-3 mb-0 text-[0.9rem] text-muted-foreground">
                      {group ? (full ? a.group.full(MAX_SUBMISSIONS) : a.group.stopped) : a.used}
                    </p>
                  )}
                  {/* Every button in one row at the card's lower right, as on the send page. */}
                  <div class="mt-auto flex flex-row-reverse flex-wrap items-center gap-x-3 gap-y-2 pt-3">
                    {done ? (
                      <Button type="button" onClick={askAgain}>
                        {group ? a.group.again : a.askAgain}
                      </Button>
                    ) : (
                      <Button type="button" disabled={!made} onClick={() => made && copy(made.url)}>
                        <SwapLabel
                          idle={a.copy}
                          active={a.copyNote.copied}
                          on={note === "copied"}
                        />
                      </Button>
                    )}
                    <span
                      class={`text-[0.85rem] text-muted-foreground ${note === "copied" ? "sr-only" : ""}`}
                      role="status"
                    >
                      {note && a.copyNote[note]}
                    </span>
                  </div>
                </CardContent>
              </Card>
            </li>
          </ul>
          {!done && (
            <p class={`mt-3 mb-0 ${caption}`}>{form.group ? a.group.keepOpen : a.keepOpen}</p>
          )}
          {/* A group request has no fingerprint field (decision 0108), and a used request needs none. */}
          {!form.group && !done && (
            <div class={`mt-6 ${field}`}>
              <Label htmlFor={`${id}-fingerprint`}>{a.fingerprint.label}</Label>
              <Input
                id={`${id}-fingerprint`}
                name="fingerprint"
                type="text"
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellcheck={false}
                className="font-mono"
                value={typed}
                onInput={(event) => setTyped(event.currentTarget.value)}
                aria-invalid={result === "no-match" ? "true" : "false"}
                aria-describedby={`${id}-help ${id}-result`}
              />
              <p id={`${id}-help`} class={`m-0 ${caption}`}>
                {a.fingerprint.help}
              </p>
              {/* Always there, so a screen reader announces each result as it changes. */}
              <p
                id={`${id}-result`}
                class={`m-0 text-[0.9rem] empty:sr-only ${result === "no-match" ? "text-destructive" : result === "match" ? matchColor : "text-muted-foreground"}`}
                aria-live="polite"
              >
                {resultText}
              </p>
            </div>
          )}
          {group && (
            <section aria-labelledby={`${id}-submissions`} class="mt-8">
              <h2 id={`${id}-submissions`} class={subHeading}>
                {a.group.heading}
              </h2>
              <div class="flex flex-wrap items-center gap-3">
                <p class="m-0" role="status">
                  {latest && (
                    <span class="sr-only">{a.group.latest(latest.from || t.common.sender)} </span>
                  )}
                  {a.group.count(submissions.length, MAX_SUBMISSIONS)}
                </p>
                {!done && !confirming && (
                  <Button
                    id={`${id}-stop`}
                    type="button"
                    variant="outline"
                    onClick={() => confirm(true)}
                  >
                    {a.group.stop}
                  </Button>
                )}
              </div>
              {!done && confirming && (
                <fieldset class="m-0 mt-3 border-0 p-0">
                  <legend class="mb-3 p-0">{a.group.confirm}</legend>
                  <div class="flex flex-wrap items-center gap-3">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setStopped(true);
                        setConfirming(false);
                      }}
                    >
                      {a.group.stopYes}
                    </Button>
                    <Button id={`${id}-keep`} type="button" onClick={() => confirm(false)}>
                      {a.group.keep}
                    </Button>
                  </div>
                </fieldset>
              )}
              {/* Plain text, never markup, and kept from the browser's translation service. */}
              <ol class="m-0 mt-4 flex list-none flex-col gap-4 p-0" translate={false}>
                {submissions.map((submission, i) => (
                  <li key={i} class="rounded-2xl border-2 border-border bg-card p-4">
                    <p class="m-0 mb-2 text-[0.85rem] font-medium text-muted-foreground wrap-anywhere">
                      {t.receive.from(submission.from || t.common.sender)}
                      <span aria-hidden="true"> · </span>
                      {t.receive.notVerified}
                    </p>
                    <dl class="m-0 flex flex-col gap-2">
                      {submission.texts.map((item, j) => (
                        <div key={j}>
                          <dt class="font-semibold wrap-anywhere">{item.label}</dt>
                          <dd class="m-0 whitespace-pre-wrap wrap-anywhere">{item.text}</dd>
                        </div>
                      ))}
                    </dl>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </section>
      )}
    </Page>
  );
}
