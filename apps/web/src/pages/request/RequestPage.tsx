// The Request a file page, in three steps (FID-775): step 1 builds one form
// (FormBuilder), step 2 picks who submits and a name, and Add link adds a card in step 3
// (RequestLink) that makes that link's request. The rules are the decisions': 0084 and 0112 for
// the page, with 0074 for its wait, 0107 and 0109 the form, 0108, 0116, 0122 and 0138 group
// links, 0119, 0123 and 0225 template links, 0120 the safety number, 0145 the requester's name. Every
// request lives only in this tab's memory, so the page asks before the tab goes while any link is
// not done.

import { type Field, formFits, parseTemplate, type Template } from "@fidant/transfer/form";
import { hasForbiddenCharacters, MAX_FROM_LENGTH } from "@fidant/transfer/frames";
import {
  isSubmissionLimit,
  MAX_GROUP_TAB_BYTES,
  MAX_SUBMISSIONS,
} from "@fidant/transfer/group-caps";
import { webRtcAvailable } from "@fidant/transfer/peer";
import { answerCheck, askAnew, type NumberCheck, numberCheck } from "@fidant/transfer/request-pin";
import type { LastCheck } from "@fidant/transfer/sender-state";
import { serverWatch } from "@fidant/transfer/server-watch";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";
import { Button, dropRepeat } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { CheckDialog } from "../../components/CheckDialog.tsx";
import { FormField } from "../../components/form.tsx";
import { LostServer } from "../../components/LostServer.tsx";
import { Page } from "../../components/layout.tsx";
import { useNotifyMe } from "../../components/NotifyMe.tsx";
import { PageBar, SmallWindowStatus } from "../../components/PageBar.tsx";
import { focusAfterRemove } from "../../components/RemoveButton.tsx";
import { Step, StepActions } from "../../components/step.tsx";
import { FieldError, Hint, Problem } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import { overallStatus, type TransferStatus } from "../../lib/favicon.ts";
import { formatBytes } from "../../lib/format.ts";
import { glideTo } from "../../lib/navigate.ts";
import { useAskFirst } from "../../lib/use-ask-first.ts";
import { useLeaveWarning } from "../../lib/use-leave-warning.ts";
import { useLinksStep } from "../../lib/use-links-step.ts";
import { askAtTap } from "../../lib/wake-lock.ts";
import type { ReceivePreview, Submission } from "../receive/ReceivePage.tsx";
import { holdsBack, type LinkPage } from "../receive/view.ts";
import { FormActions } from "./FormActions.tsx";
import { type BuilderPreview, draftOf, FormBuilder, type Item, toItems } from "./FormBuilder.tsx";
import { answering, MAX_REQUEST_LINKS, TAB_FULL_BYTES } from "./group-full.ts";
import { type LinkFields, LinkForm } from "./LinkForm.tsx";
import { checkId, nameId, RequestLink } from "./RequestLink.tsx";
import { type BarLink, linkTraces, requestBar, tabStatus, waits } from "./request-bar.ts";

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
  lostServer?: boolean;
  /** Each link in a state of its own, with the safety number it asks to compare (empty once its connection ended), whether the requester answered it and why one before wasn't confirmed, in place of `links`. */
  each?: (RequestPreview & { number?: string; said?: boolean; lastCheck?: LastCheck })[];
};

/** `all` with `key` set, or without it once `value` is undefined. */
function put<T>(all: Record<number, T>, key: number, value: T | undefined): Record<number, T> {
  const { [key]: _, ...rest } = all;
  return value === undefined ? rest : { ...rest, [key]: value };
}

/** A group card's files, and its files plus the memory its pairings and parked join reserve. */
export type TabBytes = { files: number; held: number };

/** Why the requester's name can't go, or "" (decision 0145). */
type FromError = "" | "unsafe" | "tooLong";

const START_LINK: LinkFields = {
  group: false,
  verify: "plain",
  max: String(MAX_SUBMISSIONS),
  maxError: false,
  name: "",
  nameError: "",
};

/** Step 2 as a page opened from `template`, if any, starts it (decisions 0123 and 0225). */
const startLink = (template: Template | "invalid" | undefined): LinkFields =>
  template === "invalid" || !template
    ? START_LINK
    : { ...START_LINK, group: template.group, max: String(template.max ?? MAX_SUBMISSIONS) };

/** A request link on the page: its card's key, its name, who submits, a group's limit, and whether it asks for a safety number. */
type Link = { key: number; name: string; group: boolean; max: number; check: boolean };

export function RequestPage({
  onStatus,
  onSeen,
  shown,
  preview,
}: {
  /**
   * "active" from the moment the page holds a request until every link's file or text has
   * arrived, or a group's collecting ended, waiting included, since closing the tab loses the
   * requests; "done" once every link is done.
   */
  onStatus(status: TransferStatus): void;
  /** Told whether step 3 is the open step, so the menu's live dot waits until the links are seen. */
  onSeen(seen: boolean): void;
  /** False while another page is showing and this one is kept hidden. */
  shown: boolean;
  /** The page's state under example links that make no request. Only the dev panel (src/dev) passes it. */
  preview?: RequestPreview | undefined;
}) {
  const { t, lang } = useI18n();
  const a = t.request;
  const id = useId();
  // Counts start-overs, so focus moves to the new form's heading.
  const [count, setCount] = useState(0);
  // A template link's fields, group and limit (decisions 0123 and 0225), held in state so the steps
  // start from them again on Request another file, or "invalid" when the link can't be read.
  const [template, setTemplate] = useState<Template | "invalid" | undefined>(undefined);
  // The form's fields, from the first Add link on; each link's card makes its own request.
  const [form, setForm] = useState<Field[] | undefined>(undefined);
  // The requester's own name, optional, which locks with the form and stays for the next one.
  const [from, setFrom] = useState("");
  const [fromError, setFromError] = useState<FromError>("");
  // Step 1's fields as typed, and as they would go; Continue opens step 2, which picks who submits
  // (decision 0108).
  const [items, setItems] = useState<Item[]>([]);
  const draft = draftOf(items);
  const [continued, setContinued] = useState(false);
  const [linkFields, setLinkFields] = useState(START_LINK);
  const changeLink = (patch: Partial<LinkFields>) => setLinkFields((all) => ({ ...all, ...patch }));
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
  const onUnpinned = useCallback(
    (link: number) =>
      setChecks((all) => {
        const next = askAnew(all[link]);
        return next === all[link] ? all : { ...all, [link]: next };
      }),
    [],
  );
  const changeCheck = (link: number, change: Partial<NumberCheck>) =>
    setChecks((all) => {
      const check = all[link];
      return check ? { ...all, [link]: { ...check, ...change } } : all;
    });
  const each = useMemo(() => preview?.each?.map((own) => ({ ...preview, ...own })), [preview]);
  const linkOf = (checkKey: string) => links.find((link) => checkId(link.key) === checkKey)?.key;
  // Each card's receive pages, by its key and theirs, and whether, once done, it has a file to download.
  // ponytail: each progress step (100 ms) draws the whole page again; move these into the bar if that costs too much.
  const [pages, setPages] = useState<Record<number, Record<number, LinkPage>>>({});
  const onBar = useCallback(
    (link: number, page: number, bar: LinkPage | undefined) =>
      setPages((all) => {
        const own = put(all[link] ?? {}, page, bar);
        return put(all, link, Object.keys(own).length > 0 ? own : undefined);
      }),
    [],
  );
  const [unsaved, setUnsaved] = useState<Record<number, true>>({});
  const onUnsaved = useCallback(
    (link: number, value: boolean) => setUnsaved((all) => put(all, link, value || undefined)),
    [],
  );
  const notifyMe = useNotifyMe(useId(), links.length > 0);
  const [lostServer, setLostServer] = useState(false);
  const [server] = useState(() => serverWatch(setLostServer));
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
      askAtTap();
      const read = parseTemplate(location.hash);
      setTemplate(read);
      if (read !== "invalid" && read) {
        setItems(toItems(read.fields));
      }
      setLinkFields(startLink(read));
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
    // A state past step 1 shows the request's fields there.
    setItems(toItems(preview.building?.fields ?? fields, preview.building?.touched));
    setFrom(preview.requester ?? "");
    setFromError(preview.fromError ?? "");
    setLostServer(preview.lostServer ?? false);
    setContinued(preview.building?.continued ?? !preview.building);
    setAtLinks(!preview.building);
    setSeenLinks(!preview.building);
    changeLink({ group: preview.building?.group ?? group });
    setLinks(
      preview.building
        ? []
        : Array.from({ length: preview.each?.length ?? preview.links ?? 1 }, (_, i) => ({
            key: i,
            name: a.form.defaultName(group, i + 1),
            group,
            max: preview.max ?? MAX_SUBMISSIONS,
            check: preview.each?.[i]?.number !== undefined,
          })),
    );
    setChecks(
      Object.fromEntries(
        (preview.each ?? []).map(({ number, said, lastCheck }, i) => [
          i,
          number !== undefined
            ? {
                key: "preview",
                number: number || undefined,
                said,
                later: said === undefined,
                ...(lastCheck && { lastCheck }),
              }
            : undefined,
        ]),
      ),
    );
  }, [preview]);

  const open = links.filter((link) => statuses[link.key] !== "done");
  const full = open.length >= MAX_REQUEST_LINKS;
  // Why Add link is off, or "": the cap, then the tab's memory for a group, then the draft's
  // reason until the form is locked.
  const addWhy = full
    ? "linksFull"
    : linkFields.group && tabFiles > TAB_FULL_BYTES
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
    const { group, verify, max, name } = linkFields;
    // A number input's value is "" while what is typed is no number, and "" reads as 0.
    const limit = Number(max);
    if (group && !isSubmissionLimit(limit)) {
      changeLink({ maxError: true });
      document.getElementById(`${id}-max`)?.focus();
      return;
    }
    const input = document.getElementById(`${id}-name`) as HTMLInputElement | null;
    const n = nextNumber(group);
    const named = name.trim() || a.form.defaultName(group, n);
    if (names.includes(named)) {
      changeLink({ nameError: "taken" });
      input?.focus();
      return;
    }
    madeCount.current[group ? "group" : "person"] = n;
    setForm(form ?? draft.fields);
    setLinks((list) => [
      ...list,
      {
        key: nextKey.current++,
        name: named,
        group,
        max: limit,
        check: !group && verify === "check",
      },
    ]);
    changeLink({ name: "", nameError: "" });
    // Focus stays for the next name, as on the send page, unless this link reaches the cap, which
    // turns the name off: then it moves to step 2's Continue, on since a link exists.
    (open.length + 1 >= MAX_REQUEST_LINKS ? document.getElementById(`${id}-next`) : input)?.focus();
    if (links.length === 0) {
      setCue(true);
    }
  };

  const allDone = links.length > 0 && open.length === 0;
  const closed = links.filter((link) => link.group && statuses[link.key] === "done");
  const answers = answering(
    closed.map(({ key }) => key),
    open.length,
  );
  const status = overallStatus(
    links.map(({ key }) =>
      tabStatus(
        statuses[key] ?? (preview ? "idle" : "active"),
        unsaved[key] === true,
        Object.values(pages[key] ?? {}),
      ),
    ),
  );
  useEffect(() => {
    onStatus(status);
    return () => onStatus("idle");
  }, [onStatus, status]);
  // Closing or reloading the tab ends every request, so ask first while any link is not done. The
  // receive page asks too while it waits or receives, or, once done, while it holds a file never
  // downloaded; this also covers its problem views, from which the same request can still wait again,
  // and a stopped group's files, which no receive page holds (decision 0216).
  const fileLeft = Object.keys(unsaved).length > 0;
  const holds =
    (open.length > 0 || links.some((link) => link.group && unsaved[link.key])) && !preview;
  useLeaveWarning(holds);

  const onRemove = (key: number) => {
    setLinks((list) => list.filter((link) => link.key !== key));
    setStatuses((all) => put(all, key, undefined));
    setChecks((all) => put(all, key, undefined));
    setUnsaved((all) => put(all, key, undefined));
    if (links.length === 1) {
      notifyMe.clear();
    }
    focusAfterRemove(
      links.map((link) => link.key),
      key,
      `${id}-name`,
    );
  };

  const hasLinks = links.length > 0;
  // Step 3 waits below the fold until the requester continues or scrolls to it.
  const { atLinks, setAtLinks, seenLinks, setSeenLinks } = useLinksStep(
    () => linksHeading.current?.parentElement,
    hasLinks,
    onSeen,
  );

  // Starting over drops every card, so it asks first while one holds the only copy of a file (decision 0243).
  const again = useAskFirst(fileLeft, () => {
    setForm(undefined);
    setItems(template !== "invalid" && template ? toItems(template.fields) : []);
    setContinued(false);
    setLinkFields(startLink(template));
    setLinks([]);
    setStatuses({});
    setChecks({});
    setUnsaved({});
    notifyMe.clear();
    setCue(false);
    setCount((n) => n + 1);
  });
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

  const barLinks = links.map(({ key, name, group }) => {
    const check = checks[key];
    return {
      key,
      name,
      group,
      done: statuses[key] === "done",
      compare: check?.number !== undefined && check.said === undefined,
      unsaved: group && unsaved[key] === true,
      pages: Object.values(pages[key] ?? {}),
    };
  });
  const bar = requestBar(t, barLinks);
  const waiting = barLinks.filter(waits);
  const asks = bar?.link;
  const barSub = asks ? (
    <>
      <span class="inline-block max-w-full truncate align-bottom" translate={false}>
        {asks.name}
      </span>
      {` · ${bar.sub}`}
    </>
  ) : (
    bar?.sub
  );
  const showButton = useRef<HTMLButtonElement>(null);
  // Show hides Notify me and its answer, which share its cell, so it takes the focus one of them had.
  useLayoutEffect(() => {
    const show = showButton.current;
    if (show?.parentElement?.contains(document.activeElement)) {
      show.focus();
    }
  }, [asks === undefined]);
  // Never a button, so a held Enter accepts nothing.
  const onShow = ({ key, compare, pages }: BarLink) => {
    const name = document.getElementById(nameId(key));
    const card = name?.closest("li");
    const find = (part: string) => card?.querySelector<HTMLElement>(part);
    const held = pages.some(holdsBack);
    const part =
      (held && !compare && find("[data-holds]")) ||
      ((held || compare) && find("[data-status]:not(:empty)")) ||
      find("[role=alert] h2") ||
      find("h2, h3") ||
      name;
    if (card && part) {
      part.tabIndex = -1;
      glideTo(card, part);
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

  // Three steps (FID-775): what to ask for, create the links, then the links'
  // cards, which hold what arrives on each.
  return (
    <Page tall banner={lostServer && <LostServer shown={shown}>{t.send.lostServer}</LostServer>}>
      <Step n={1} of={3} heading={a.title} headingId={`${id}-title`} lede={a.lede}>
        {/* Not components/NameField.tsx: with this page too, that would be one more script for each of
            the three pages to load. */}
        <FormField class="my-8">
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
            <FieldError id={`${id}-from-error`}>
              {fromError === "unsafe" ? t.send.fromError.unsafe : a.form.fromTooLong}
            </FieldError>
          )}
          <Hint id={`${id}-from-hint`} class="m-0">
            {a.form.fromHint}
          </Hint>
        </FormField>
        <h2 ref={formHeading} class="mt-0 mb-2 text-base font-semibold">
          {a.form.heading}
        </h2>
        {template && !form && (
          <Hint class="mt-0 mb-2" error={template === "invalid"}>
            {template === "invalid" ? a.form.badTemplate : a.form.fromTemplate}
          </Hint>
        )}
        <FormBuilder items={items} setItems={setItems} locked={form !== undefined} />
        <FormActions
          id={id}
          // A locked form can always go as a template link.
          draft={form ? { fields: form, why: "" } : draft}
          locked={form !== undefined}
          link={linkFields}
          onContinue={() => {
            setContinued(true);
            // The frame comes after the render that adds step 2.
            requestAnimationFrame(() => goTo(createHeading.current));
          }}
        />
      </Step>
      {continued && (
        <Step
          n={2}
          of={3}
          heading={a.form.createHeading}
          headingId={`${id}-create`}
          headingProps={{ ref: createHeading }}
          last={!(hasLinks && atLinks)}
          active={!(hasLinks && seenLinks)}
        >
          <LinkForm
            id={id}
            fields={linkFields}
            onChange={changeLink}
            onSubmit={onAdd}
            placeholder={a.form.defaultName(linkFields.group, nextNumber(linkFields.group))}
            full={full}
            why={
              addWhy === "linksFull"
                ? a.form.linksFull(MAX_REQUEST_LINKS)
                : addWhy === "tabFull"
                  ? a.form.tabFull(formatBytes(MAX_GROUP_TAB_BYTES, lang))
                  : addWhy && a.form[addWhy]
            }
          />
          <StepActions>
            <Button
              id={`${id}-next`}
              disabled={links.length === 0}
              onClick={() => goTo(linksHeading.current)}
            >
              {t.send.continue}
            </Button>
          </StepActions>
        </Step>
      )}
      {links.length > 0 && form && (
        <Step
          n={3}
          of={3}
          heading={a.linksHeading}
          headingId={`${id}-links`}
          headingProps={{ ref: linksHeading }}
          last
          active={seenLinks}
        >
          {bar && links.length > 1 && (
            <SmallWindowStatus>
              {bar.main}. {barSub && <>{barSub}.</>}
            </SmallWindowStatus>
          )}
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
                preview={each?.[link.key] ?? preview}
                tab={tab}
                tabFiles={tabFiles}
                answers={answers.includes(link.key)}
                onTab={onTab}
                server={server}
                onNumber={onNumber}
                onUnpinned={onUnpinned}
                onCompare={(key) => changeCheck(key, { said: undefined, later: false })}
                onStatus={report}
                onBar={onBar}
                onUnsaved={onUnsaved}
                onBlocked={block}
                onRemove={onRemove}
              />
            ))}
          </ul>
          {allDone ? (
            <StepActions>
              <Button
                aria-describedby={again.asking ? `${id}-lost` : undefined}
                onKeyDown={dropRepeat}
                ref={again.button}
                onClick={again.onClick}
              >
                {again.asking
                  ? t.openTransfer.clearAnyway
                  : links.every((link) => link.group)
                    ? a.group.again
                    : a.askAgain}
              </Button>
              <p id={`${id}-lost`} class="m-0 text-[0.9rem]" role="status">
                {again.asking && t.openTransfer.unsaved.request}
              </p>
            </StepActions>
          ) : (
            waiting.length > 0 && (
              <Hint class="mt-3 mb-0">
                {waiting.some((link) => !link.group) ? a.keepOpen : a.group.keepOpen}
              </Hint>
            )
          )}
        </Step>
      )}
      <CheckDialog
        items={links.flatMap((link) => {
          const check = checks[link.key];
          return check?.number !== undefined && check.said === undefined
            ? [
                {
                  id: checkId(link.key),
                  name: link.name,
                  number: check.number,
                  later: check.later,
                  mismatched: check.lastCheck === "differed",
                },
              ]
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
        {cue && links.length > 0 && `${t.send.step(3, 3)}: ${a.linksHeading}`}
      </p>
      {bar && (
        <PageBar
          {...bar}
          sub={barSub}
          traces={linkTraces(barLinks)}
          facts={[]}
          visible={shown}
          notifyMe={notifyMe}
          action={
            asks && (
              <Button
                ref={showButton}
                size="sm"
                className="col-start-1 row-start-1"
                aria-label={a.bar.showFor(asks.name)}
                onClick={() => onShow(asks)}
              >
                {a.bar.show}
              </Button>
            )
          }
        />
      )}
    </Page>
  );
}
