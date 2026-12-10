// The Request a file page (decisions 0063, 0074 and 0112), in the send page's three steps (FID-775):
// it builds one form, makes request links for it, and shows each link's card (RequestLink), which
// waits on it for a sender.
//
// - Step 1 is the form (FormBuilder, decision 0107): the fields the request asks for. Step 2 picks
//   who submits and a name that never leaves the page (Person n or Group n when left empty, the
//   next one free), and Add link adds a card in step 3, which makes that link's own request (keys,
//   link and pin: RequestLink). The first Add link locks the form. Names are unique on the page.
//   Step 1 also takes the requester's own name (decision 0145), which locks with the form and goes
//   to every link's sender in FORM, never in a link.
//   A group link picks how many submissions it stops after (decision 0138), which keeps its value
//   between adds too.
//   A one-person link also picks its verification, Link or Safety number (decision 0120), which
//   keeps its value between adds; each card keeps the kind it was added with. The page keeps each
//   Safety-number card's check and asks in one dialog for all of them, in card order.
//   At most MAX_REQUEST_LINKS links wait at once; a done one no longer counts.
//   Each request lives only in this tab's memory, so closing or reloading the tab ends it, and the
//   page asks before the tab goes while any link is not done: unused, or a group's still
//   collecting.
// - Remove on a card drops that link, as on the send page. The form stays locked, even once no
//   link is left.
// - All group links share one memory ceiling, MAX_GROUP_TAB_BYTES (decision 0122): the page keeps
//   each group card's files and reservations in `tab`, and while their files pass TAB_FULL_BYTES,
//   Add link is off for a group. A removed card stops counting at once.
// - Once every link is done, this page offers a new request, with an empty form and no links, or
//   the template's fields and pick again.
// - Opened from a template link, /request#t=… (decision 0119), step 1 starts with the template's
//   fields and step 2 on its pick, One person or A group (decision 0123), read once at load. The
//   fragment stays in the address, so a reload reads it again. Copy template link in step 1 copies
//   the form's fields and step 2's current pick as such a link to the clipboard, and shows it on
//   the page when the clipboard refuses.

import { type Field, formFits, parseTemplate, templateFragment } from "@fidant/transfer/form";
import { hasForbiddenCharacters, MAX_FROM_LENGTH } from "@fidant/transfer/frames";
import { MAX_GROUP_TAB_BYTES, MAX_SUBMISSIONS } from "@fidant/transfer/group-caps";
import { webRtcAvailable } from "@fidant/transfer/peer";
import { answerCheck, type NumberCheck, numberCheck } from "@fidant/transfer/request-pin";
import { useCallback, useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, buttonVariants } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { CheckDialog } from "../components/CheckDialog.tsx";
import { useI18n } from "../i18n/I18n.tsx";
import { overallStatus, type TransferStatus } from "../lib/favicon.ts";
import { formatBytes } from "../lib/format.ts";
import type { ReceivePreview, Submission } from "../receive/ReceivePage.tsx";
import {
  field,
  fieldError,
  glideTo,
  hint,
  lastStep,
  lede,
  Page,
  Problem,
  SwapLabel,
  stepLabel,
  useCopyNote,
} from "../ui.tsx";
import { type BuilderPreview, type Draft, FormBuilder } from "./FormBuilder.tsx";
import { TAB_FULL_BYTES } from "./group-full.ts";
import { checkId, RequestLink } from "./RequestLink.tsx";

const stepSection = "mt-12 scroll-mt-16 border-t border-border pt-8";
const stepHeading = "m-0 text-[1.75rem] font-bold";

const PREVIEW_FIELDS: Field[] = [{ kind: "file", label: "Annual report" }];

/**
 * A state the dev panel (src/dev) puts the page in: the receive page's, plus the page's own. Left
 * out, a field takes the default: a locked one-file form for one person, nothing typed.
 */
export type RequestPreview = ReceivePreview & {
  /** Step 1 still open with these fields, and no link yet. */
  building?: BuilderPreview;
  fields?: Field[];
  /** The requester's name, none when left out, and what is wrong with it. */
  requester?: string;
  fromError?: FromError;
  group?: boolean;
  /** A group link's limit; MAX_SUBMISSIONS when left out. */
  max?: number;
  submissions?: Submission[];
  stopped?: boolean;
  confirming?: boolean;
  /** The fingerprint typed into the field, and the current sender's. */
  typed?: string;
  sender?: string;
  /** How many links of the same kind, each in this state; 1 when left out. */
  links?: number;
};

/**
 * Links that may wait at once. The server parks at most LIMITS.parkedPerAddress waiting joins per
 * client address (apps/server/src/signaling.ts), shared by every tab on it; a link past them
 * still works, but retries every few seconds (decision 0112).
 */
export const MAX_REQUEST_LINKS = 8;

/** A group card's files, and its files plus the memory its pairings and parked join reserve. */
export type TabBytes = { files: number; held: number };

/** Why the requester's name can't go, or "" (decision 0145). */
type FromError = "" | "unsafe" | "tooLong";

/** A one-person link's verification (decision 0120): the link alone, or a safety number too. */
const VERIFY_KINDS = ["plain", "check"] as const;
type VerifyKind = (typeof VERIFY_KINDS)[number];

/** A request link on the page: its card's key, its name, who submits, a group's limit, and whether it asks for a safety number. */
type Link = { key: number; name: string; group: boolean; max: number; check: boolean };

export function RequestPage({
  onStatus,
  shown,
  preview,
}: {
  /**
   * "active" from the moment the page holds a request until every link's file or text has
   * arrived, or a group's collecting ended, waiting included, since closing the tab loses the
   * requests; "done" once every link is done.
   */
  onStatus(status: TransferStatus): void;
  /** False while another page is showing and this one is kept hidden. */
  shown: boolean;
  /** The page's state under example links that make no request. Only the dev panel (src/dev) passes it. */
  preview?: RequestPreview | undefined;
}) {
  const { t, lang } = useI18n();
  const a = t.request;
  const id = useId();
  // Counts start-overs, so a new one remounts the form.
  const [count, setCount] = useState(0);
  // A template link's fields and group (decision 0123), held in state so the builder seeds from the
  // same object on each remount (Request another file), or "invalid" when the link can't be read.
  const [template, setTemplate] = useState<BuilderPreview | "invalid" | undefined>(undefined);
  // The form's fields, from the first Add link on; each link's card makes its own request.
  const [form, setForm] = useState<Field[] | undefined>(undefined);
  // The requester's own name, optional, which locks with the form and stays for the next one.
  const [from, setFrom] = useState("");
  const [fromError, setFromError] = useState<FromError>("");
  // Step 1's fields as they would go; Continue opens step 2, which picks who submits (decision 0108).
  const [draft, setDraft] = useState<Draft>({ fields: [], why: "needField" });
  const [continued, setContinued] = useState(false);
  const [pick, setPick] = useState(false);
  // A one-person link's verification, kept between adds; a group link has none (decision 0120).
  const [verify, setVerify] = useState<VerifyKind>("plain");
  // A group link's limit as typed, kept between adds (decision 0138).
  const [max, setMax] = useState(String(MAX_SUBMISSIONS));
  const [maxError, setMaxError] = useState(false);
  // The next link's name, only ever on this page; left empty, it is the placeholder: the next
  // Person n or Group n, counted per kind over this tab's links, skipping names in use.
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<"" | "taken">("");
  const madeCount = useRef({ person: 0, group: 0 });
  const [links, setLinks] = useState<Link[]>([]);
  const nextKey = useRef(0);
  // Each card's status, by its key.
  const [statuses, setStatuses] = useState<Record<number, TransferStatus>>({});
  const report = useCallback(
    (key: number, status: TransferStatus) => setStatuses((all) => ({ ...all, [key]: status })),
    [],
  );
  // Each Safety-number card's check, by its key (decision 0120).
  const [checks, setChecks] = useState<Record<number, NumberCheck | undefined>>({});
  const onNumber = useCallback(
    (link: number, key: string, number: string | undefined) =>
      setChecks((all) => {
        const next = numberCheck(all[link], key, number);
        return next === all[link] ? all : { ...all, [link]: next };
      }),
    [],
  );
  const changeCheck = (link: number, change: Partial<NumberCheck>) =>
    setChecks((all) => {
      const check = all[link];
      return check ? { ...all, [link]: { ...check, ...change } } : all;
    });
  const linkOf = (checkKey: string) => links.find((link) => checkId(link.key) === checkKey)?.key;
  const [blocked, setBlocked] = useState(false);
  const block = useCallback(() => setBlocked(true), []);
  // Each group card's bytes by key, which the cards write as they render (RequestLink), and the
  // sums, whose changes render every card again, so a card waiting for room sees it free.
  const tab = useRef(new Map<number, TabBytes>()).current;
  const [tabFiles, setTabFiles] = useState(0);
  const [, setTabHeld] = useState(0);
  const onTab = useCallback(() => {
    let files = 0;
    let held = 0;
    for (const each of tab.values()) {
      files += each.files;
      held += each.held;
    }
    setTabFiles(files);
    setTabHeld(held);
  }, []);
  // Screen readers hear it when the first link's card appears, since focus stays in step 2.
  const [cue, setCue] = useState(false);
  const linksHeading = useRef<HTMLHeadingElement>(null);
  const createHeading = useRef<HTMLHeadingElement>(null);
  const formHeading = useRef<HTMLHeadingElement>(null);
  const { note, copy } = useCopyNote();
  // The note clears after 4 s; the fallback link stays until a copy works.
  const [copyFailed, setCopyFailed] = useState(false);
  useEffect(() => {
    if (note) {
      setCopyFailed(note === "failed");
    }
  }, [note]);

  const names = links.map((link) => link.name);
  const nextNumber = (group: boolean) => {
    let n = madeCount.current[group ? "group" : "person"] + 1;
    while (names.includes(a.form.defaultName(group, n))) {
      n++;
    }
    return n;
  };

  // Never during prerender, where effects don't run.
  useEffect(() => {
    // As on a receive link: a browser without WebRTC could never take the file.
    if (!preview && !webRtcAvailable()) {
      setBlocked(true);
    }
    if (!preview) {
      const read = parseTemplate(location.hash);
      setTemplate(read);
      setPick(read !== "invalid" && !!read?.group);
    }
    // A template link opened in a tab already on this page changes only the fragment, so load it
    // afresh; the beforeunload prompt still guards live links.
    const reload = () => location.hash.startsWith("#t=") && location.reload();
    if (!preview) {
      addEventListener("hashchange", reload);
    }
    return () => removeEventListener("hashchange", reload);
  }, []);
  // Each dev panel state replaces the page's state in place.
  useEffect(() => {
    if (!preview) {
      return;
    }
    const fields = preview.fields ?? PREVIEW_FIELDS;
    const group = preview.group ?? false;
    setForm(preview.building ? undefined : fields);
    setFrom(preview.requester ?? "");
    setFromError(preview.fromError ?? "");
    setContinued(preview.building?.continued ?? !preview.building);
    setPick(preview.building?.group ?? group);
    setLinks(
      preview.building
        ? []
        : Array.from({ length: preview.links ?? 1 }, (_, i) => ({
            key: i,
            name: a.form.defaultName(group, i + 1),
            group,
            max: preview.max ?? MAX_SUBMISSIONS,
            check: false,
          })),
    );
  }, [preview]);

  const open = links.filter((link) => statuses[link.key] !== "done");
  const full = open.length >= MAX_REQUEST_LINKS;
  // Why Add link is off, or "": the cap, then the tab's memory for a group, then the draft's
  // reason until the form is locked.
  const addWhy = full
    ? "linksFull"
    : pick && tabFiles > TAB_FULL_BYTES
      ? "tabFull"
      : form
        ? ""
        : draft.why;

  const onAdd = (event: Event) => {
    event.preventDefault();
    if (addWhy) {
      return;
    }
    if (!form) {
      const typed = from.trim();
      const problem = hasForbiddenCharacters(typed)
        ? "unsafe"
        : formFits(draft.fields, typed)
          ? ""
          : "tooLong";
      setFromError(problem);
      if (problem) {
        document.getElementById(`${id}-from`)?.focus();
        return;
      }
    }
    // A number input's value is "" while what is typed is no number, and "" reads as 0.
    const limit = Number(max);
    if (pick && !(Number.isInteger(limit) && limit >= 1 && limit <= MAX_SUBMISSIONS)) {
      setMaxError(true);
      document.getElementById(`${id}-max`)?.focus();
      return;
    }
    const input = document.getElementById(`${id}-name`) as HTMLInputElement | null;
    const n = nextNumber(pick);
    const named = name.trim() || a.form.defaultName(pick, n);
    if (names.includes(named)) {
      setNameError("taken");
      input?.focus();
      return;
    }
    madeCount.current[pick ? "group" : "person"] = n;
    setNameError("");
    setForm(form ?? draft.fields);
    setLinks((list) => [
      ...list,
      {
        key: nextKey.current++,
        name: named,
        group: pick,
        max: limit,
        check: !pick && verify === "check",
      },
    ]);
    setName("");
    // Focus stays for the next name, as on the send page, unless this link reaches the cap, which
    // turns the name off: then it moves to step 2's Continue, on since a link exists.
    (open.length + 1 >= MAX_REQUEST_LINKS ? document.getElementById(`${id}-next`) : input)?.focus();
    if (links.length === 0) {
      setCue(true);
    }
  };

  const templateFields = form ?? (draft.why === "" ? draft.fields : undefined);
  // A function, since the prerender has no location. Always /request, also on /sv/be-om:
  // prepaint.js sends a Swedish browser on with the fragment.
  const templateUrl = (fields: Field[]) =>
    `${location.origin}/request${templateFragment({ fields, group: pick })}`;

  const allDone = links.length > 0 && open.length === 0;
  useEffect(
    () =>
      onStatus(
        overallStatus(links.map((link) => statuses[link.key] ?? (preview ? "idle" : "active"))),
      ),
    [onStatus, links, statuses],
  );
  // Closing or reloading the tab ends every request, so ask first while any link is not done. The
  // receive page asks too while it waits or receives, or, once done, while it holds a file never
  // downloaded; this also covers its problem views, from which the same request can still wait again.
  const holds = open.length > 0 && !preview;
  useEffect(() => {
    if (!holds) {
      return;
    }
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [holds]);

  const onRemove = (key: number) => {
    const index = links.findIndex((link) => link.key === key);
    const neighbour = links[index + 1] ?? links[index - 1];
    setLinks((list) => list.filter((link) => link.key !== key));
    setStatuses(({ [key]: _, ...rest }) => rest);
    setChecks(({ [key]: _, ...rest }) => rest);
    // The removed card held focus; refocus after the re-render.
    requestAnimationFrame(() => {
      const button = neighbour
        ? document.querySelector<HTMLElement>(`[data-remove="${neighbour.key}"]`)
        : null;
      (button ?? document.getElementById(`${id}-name`))?.focus();
    });
  };

  const askAgain = () => {
    setForm(undefined);
    setContinued(false);
    setPick(template !== "invalid" && !!template?.group);
    setVerify("plain");
    setMax(String(MAX_SUBMISSIONS));
    setMaxError(false);
    setName("");
    setNameError("");
    setLinks([]);
    setStatuses({});
    setChecks({});
    setCue(false);
    setCount((n) => n + 1);
  };
  // Request another file is gone once pressed: focus moves to the new form's heading.
  useEffect(() => {
    const heading = formHeading.current;
    if (count > 0 && heading && !preview) {
      heading.tabIndex = -1;
      heading.focus();
    }
  }, [count]);
  // Each Continue glides to the next step and moves focus to its heading.
  const goTo = (heading: HTMLHeadingElement | null) => {
    if (heading) {
      glideTo(heading.parentElement ?? heading);
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  };

  if (blocked) {
    const problem = t.receive.problems.browser;
    return (
      <Page>
        <Problem title={problem.title} body={problem.body} />
      </Page>
    );
  }

  // The send page's three steps (FID-775): what to ask for, create the links, then the links'
  // cards, which hold what arrives on each.
  const step = (n: number) => t.send.step(n, 3);
  return (
    <Page tall>
      <section aria-labelledby={`${id}-title`}>
        <p class={stepLabel}>{step(1)}</p>
        <h1 id={`${id}-title`} class="mt-0">
          {a.title}
        </h1>
        <p class={lede}>{a.lede}</p>
        {/* Not components/NameField.tsx: with this page too, that would be one more script for each of
            the three pages to load. */}
        <div class={`my-8 ${field}`}>
          <Label htmlFor={`${id}-from`}>
            {t.send.fromLabel}{" "}
            <span class="font-normal text-muted-foreground">{t.send.optional}</span>
          </Label>
          <Input
            id={`${id}-from`}
            type="text"
            autoComplete="name"
            maxLength={MAX_FROM_LENGTH}
            value={from}
            onInput={(event) => {
              setFrom(event.currentTarget.value);
              setFromError("");
            }}
            disabled={form !== undefined}
            aria-invalid={fromError ? "true" : "false"}
            aria-describedby={`${fromError ? `${id}-from-error ` : ""}${id}-from-hint`}
          />
          {fromError && (
            <p id={`${id}-from-error`} class={fieldError}>
              {fromError === "unsafe" ? t.send.fromError.unsafe : a.form.fromTooLong}
            </p>
          )}
          <p id={`${id}-from-hint`} class={`m-0 ${hint}`}>
            {a.form.fromHint}
          </p>
        </div>
        <h2 ref={formHeading} class="mt-0 mb-2 text-base font-semibold">
          {a.form.heading}
        </h2>
        {template && !form && (
          <p class={`mt-0 mb-2 ${template === "invalid" ? "text-destructive" : hint}`}>
            {template === "invalid" ? a.form.badTemplate : a.form.fromTemplate}
          </p>
        )}
        <FormBuilder
          key={count}
          locked={form && { fields: form, group: pick }}
          onChange={setDraft}
          preview={preview ? preview.building : template === "invalid" ? undefined : template}
        />
        <div class="mt-6 flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button
            type="button"
            size="lg"
            disabled={draft.why !== "" || form !== undefined}
            aria-describedby={draft.why && !form ? `${id}-why` : undefined}
            onClick={() => {
              setContinued(true);
              // The frame comes after the render that adds step 2.
              requestAnimationFrame(() => goTo(createHeading.current));
            }}
          >
            {t.send.continue}
          </Button>
          <Button
            type="button"
            size="lg"
            variant="outline"
            disabled={!templateFields}
            aria-describedby={templateFields ? undefined : `${id}-why`}
            onClick={() => templateFields && copy(templateUrl(templateFields))}
          >
            <SwapLabel
              idle={a.form.copyTemplate}
              active={a.form.templateNote.copied}
              on={note === "copied"}
            />
          </Button>
          <span
            class={`text-[0.85rem] text-muted-foreground ${note === "copied" ? "sr-only" : ""}`}
            role="status"
          >
            {note && a.form.templateNote[note]}
          </span>
        </div>
        {/* Once a copy has failed, so the requester can copy it by hand. Text, not a link. */}
        {copyFailed && templateFields && (
          <output class="mt-2 block font-mono text-[0.7rem] wrap-anywhere text-muted-foreground select-all">
            {templateUrl(templateFields)}
          </output>
        )}
        {/* Always there, so a screen reader announces why Continue is off. */}
        <p id={`${id}-why`} class={`mt-2 empty:sr-only ${hint}`} role="status">
          {!form && draft.why && a.form[draft.why]}
        </p>
        {/* Not Link, which shows the not-found page for a file. A new tab keeps the form. */}
        <p class={`mt-4 mb-0 ${hint}`}>
          {a.form.templateFormat}{" "}
          <a
            href="/request-template.txt"
            target="_blank"
            rel="noopener"
            class="rounded-sm underline underline-offset-4"
          >
            /request-template.txt
          </a>
          .
        </p>
      </section>
      {continued && (
        <section
          class={`${stepSection} ${links.length > 0 ? "" : lastStep}`}
          aria-labelledby={`${id}-create`}
        >
          <p class={stepLabel}>{step(2)}</p>
          <h2 ref={createHeading} id={`${id}-create`} class={stepHeading}>
            {a.form.createHeading}
          </h2>
          <form class="m-0" onSubmit={onAdd} noValidate>
            <fieldset class="m-0 mt-4 border-0 p-0" disabled={full}>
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
            {pick && <p class={`mt-2 mb-0 ${hint}`}>{a.form.groupNote}</p>}
            {pick && (
              <div class={`mt-6 ${field}`}>
                <Label id={`${id}-max-label`} htmlFor={`${id}-max`}>
                  {a.form.max}
                </Label>
                <div class="flex items-center gap-2">
                  <Input
                    id={`${id}-max`}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={MAX_SUBMISSIONS}
                    step={1}
                    className="w-20"
                    disabled={full}
                    value={max}
                    onInput={(event) => {
                      setMax(event.currentTarget.value);
                      setMaxError(false);
                    }}
                    aria-labelledby={`${id}-max-label ${id}-max-unit`}
                    aria-invalid={maxError ? "true" : "false"}
                    aria-describedby={`${maxError ? `${id}-max-error ` : ""}${id}-max-hint`}
                  />
                  <span id={`${id}-max-unit`}>{a.form.maxUnit}</span>
                </div>
                {maxError && (
                  <p id={`${id}-max-error`} class={fieldError}>
                    {a.form.maxError(MAX_SUBMISSIONS)}
                  </p>
                )}
                <p id={`${id}-max-hint`} class={`m-0 ${hint}`}>
                  {a.form.maxHint}
                </p>
              </div>
            )}
            {/* The send page's toggle (decision 0034), for a one-person link only (decision 0120). */}
            {!pick && (
              <fieldset class="m-0 mt-6 flex flex-col gap-2 border-0 p-0" disabled={full}>
                <legend class="mb-2 p-0 text-sm font-medium">{t.send.linkKind.label}</legend>
                {/* Native radios, so arrows move the choice; each lies unseen over its label, which wears the look of a toggle. */}
                <div class="flex w-fit max-w-full gap-0.5 rounded-xl border border-border p-0.5">
                  {VERIFY_KINDS.map((kind) => (
                    <label
                      key={kind}
                      class={`${buttonVariants({ variant: verify === kind ? "secondary" : "ghost", size: "sm" })} relative has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50`}
                    >
                      <input
                        type="radio"
                        name={`${id}-verify`}
                        value={kind}
                        class="absolute inset-0 m-0 cursor-pointer opacity-0 disabled:cursor-not-allowed"
                        checked={verify === kind}
                        onChange={() => setVerify(kind)}
                        aria-describedby={
                          kind === "check" && verify === "check" ? `${id}-number-hint` : undefined
                        }
                      />
                      {t.send.linkKind[kind]}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {!pick && verify === "check" && (
              <p id={`${id}-number-hint`} class={`mt-2 mb-0 ${hint}`}>
                {a.form.numberHint}
              </p>
            )}
            <div class={`mt-6 ${field}`}>
              <Label htmlFor={`${id}-name`}>
                {a.form.name}{" "}
                <span class="font-normal text-muted-foreground">{t.send.optional}</span>
              </Label>
              <Input
                id={`${id}-name`}
                type="text"
                autoComplete="off"
                disabled={full}
                maxLength={100}
                placeholder={a.form.defaultName(pick, nextNumber(pick))}
                value={name}
                onInput={(event) => {
                  setName(event.currentTarget.value);
                  setNameError("");
                }}
                aria-invalid={nameError ? "true" : "false"}
                aria-describedby={`${nameError ? `${id}-name-error ` : ""}${id}-name-hint`}
              />
              {nameError && (
                <p id={`${id}-name-error`} class={fieldError}>
                  {t.send.nameError[nameError]}
                </p>
              )}
              <p id={`${id}-name-hint`} class={`m-0 ${hint}`}>
                {a.form.nameHint}
              </p>
            </div>
            <Button
              type="submit"
              className="mt-6"
              disabled={addWhy !== ""}
              aria-describedby={addWhy ? `${id}-create-why` : undefined}
            >
              {a.form.addLink}
            </Button>
            {/* Always there, so a screen reader announces why Add link turned off. */}
            <p id={`${id}-create-why`} class={`mt-2 empty:sr-only ${hint}`} role="status">
              {addWhy === "linksFull"
                ? a.form.linksFull(MAX_REQUEST_LINKS)
                : addWhy === "tabFull"
                  ? a.form.tabFull(formatBytes(MAX_GROUP_TAB_BYTES, lang))
                  : addWhy && a.form[addWhy]}
            </p>
          </form>
          <Button
            type="button"
            size="lg"
            className="mt-6"
            id={`${id}-next`}
            disabled={links.length === 0}
            onClick={() => goTo(linksHeading.current)}
          >
            {t.send.continue}
          </Button>
        </section>
      )}
      {links.length > 0 && form && (
        <section class={`${stepSection} ${lastStep}`} aria-labelledby={`${id}-links`}>
          <p class={stepLabel}>{step(3)}</p>
          <h2 ref={linksHeading} id={`${id}-links`} class={stepHeading}>
            {a.linksHeading}
          </h2>
          <ul class="m-0 mt-4 grid list-none gap-3 p-0" aria-labelledby={`${id}-links`}>
            {links.map((link) => (
              <RequestLink
                key={link.key}
                linkKey={link.key}
                name={link.name}
                group={link.group}
                max={link.max}
                check={link.check}
                numbers={checks[link.key]}
                fields={form}
                from={from.trim()}
                shown={shown}
                preview={preview}
                tab={tab}
                tabFiles={tabFiles}
                onTab={onTab}
                onNumber={onNumber}
                onCompare={(key) => changeCheck(key, { said: undefined, later: false })}
                onStatus={report}
                onBlocked={block}
                onRemove={onRemove}
              />
            ))}
          </ul>
          {allDone ? (
            <Button type="button" className="mt-4" onClick={askAgain}>
              {links.every((link) => link.group) ? a.group.again : a.askAgain}
            </Button>
          ) : (
            <p class={`mt-3 mb-0 ${hint}`}>
              {open.some((link) => !link.group) ? a.keepOpen : a.group.keepOpen}
            </p>
          )}
        </section>
      )}
      <CheckDialog
        items={links.flatMap((link) => {
          const check = checks[link.key];
          return check?.number !== undefined && check.said === undefined
            ? [{ id: checkId(link.key), name: link.name, number: check.number, later: check.later }]
            : [];
        })}
        onAnswer={(checkKey, same, number) => {
          const key = linkOf(checkKey);
          if (key === undefined) {
            return;
          }
          // Through answerCheck, never changeCheck: the answer is about the number the dialog
          // showed, and since decision 0121 a match takes that sender's answer without a click.
          setChecks((all) => {
            const next = answerCheck(all[key], number, same);
            return next === all[key] ? all : { ...all, [key]: next };
          });
        }}
        onLater={(checkKey) => {
          const key = linkOf(checkKey);
          if (key !== undefined) {
            changeCheck(key, { later: true });
          }
        }}
        visible={shown}
        texts={{ ...t.send.check, ask: (_, name) => a.number.ask(name) }}
      />
      <p class="sr-only" role="status">
        {cue && links.length > 0 && `${step(3)}: ${a.linksHeading}`}
      </p>
    </Page>
  );
}
