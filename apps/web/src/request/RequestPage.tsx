// The Request a file page (decisions 0063 and 0074), in the send page's three steps (FID-775): it
// builds the form, makes a request link for it, and shows the link's card (RequestLink), which
// waits on it for a sender.
//
// - Step 1 is the form (FormBuilder, decision 0107): the fields the request asks for. Step 2 picks
//   who submits and a name that never leaves the page (Person n or Group n when left empty); its
//   Continue locks both and adds the link's card in step 3, which makes the request (keys, link and
//   pin: RequestLink). The request lives only in this tab's memory, so closing or reloading the tab
//   ends it, and the page asks before the tab goes while the link is not done: unused, or a group's
//   still collecting.
// - Once the link is done, this page offers a new request, with new keys, a new link and a new
//   card.

import type { Field, Form } from "@fidant/transfer/form";
import { webRtcAvailable } from "@fidant/transfer/peer";
import { useCallback, useEffect, useId, useRef, useState } from "preact/hooks";
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { useI18n } from "../i18n/I18n.tsx";
import type { TransferStatus } from "../lib/favicon.ts";
import type { ReceivePreview, Submission } from "../receive/ReceivePage.tsx";
import { field, glideTo, lede, Page, Problem } from "../ui.tsx";
import { type BuilderPreview, type Draft, FormBuilder } from "./FormBuilder.tsx";
import { RequestLink } from "./RequestLink.tsx";

const caption = "text-[0.9rem] text-muted-foreground";
// ponytail: copies of the send page's step classes (SendPage.tsx); share them in ui.tsx if a third page needs them.
const stepLabel = "m-0 mb-1 text-[0.85rem] font-medium text-muted-foreground";
const stepSection = "mt-12 scroll-mt-16 border-t border-border pt-8";
const stepHeading = "m-0 text-[1.75rem] font-bold";
/** The last step's height on the send page, so the two pages end alike. */
const lastStep = "min-h-[calc(100dvh-4rem)]";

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

/** A request link on the page: its card's key, its name and who submits. */
type Link = { key: number; name: string; group: boolean };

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
  // Counts requests, so a new one remounts the form and the link's card.
  const [count, setCount] = useState(0);
  // The form, from step 2's Continue on; the link's card makes the request.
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
  const [link, setLink] = useState<Link | undefined>(undefined);
  // Each card's status, by its key.
  const [statuses, setStatuses] = useState<Record<number, TransferStatus>>({});
  const report = useCallback(
    (key: number, status: TransferStatus) => setStatuses((all) => ({ ...all, [key]: status })),
    [],
  );
  const [blocked, setBlocked] = useState(false);
  const block = useCallback(() => setBlocked(true), []);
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
    setLink(preview.building ? undefined : { key: count, name: defaultName(group), group });
  }, [preview]);

  const create = (fields: Field[], group: boolean) => {
    const named = name.trim() || defaultName(group);
    madeCount.current[group ? "group" : "person"]++;
    setForm({ fields, group });
    setLink({ key: count, name: named, group });
  };

  // The link is done once its file or text has arrived, or a group's collecting ended.
  const done = link !== undefined && statuses[link.key] === "done";
  // Closing or reloading the tab ends the request, so ask first until it is done. The receive
  // page asks too while it waits or receives; this also covers its problem views, from which the
  // same request can still wait again.
  const holds = link !== undefined && !done && !preview;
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
    setForm(undefined);
    setContinued(false);
    setPick(false);
    setName("");
    setLink(undefined);
    setStatuses({});
    setCount((n) => n + 1);
  };
  // The button that was pressed is gone: step 2's Continue, which adds the link, moves focus to
  // step 3's heading and glides there, and Request another file to the new form's.
  useEffect(() => {
    const heading = link ? linkHeading.current : count > 0 ? formHeading.current : null;
    if (heading && !preview) {
      if (link && heading.parentElement) {
        glideTo(heading.parentElement);
      }
      heading.tabIndex = -1;
      heading.focus({ preventScroll: link !== undefined });
    }
  }, [link, count]);

  if (blocked) {
    const problem = t.receive.problems.browser;
    return (
      <Page>
        <Problem title={problem.title} body={problem.body} />
      </Page>
    );
  }

  // Step 1's Continue looks at the fields alone: a group's file fields are step 2's to refuse.
  const fieldsWhy = draft.why === "groupFile" ? "" : draft.why;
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
        {
          <>
            <Button
              type="button"
              size="lg"
              className="mt-6"
              disabled={fieldsWhy !== "" || form !== undefined}
              aria-describedby={fieldsWhy && !form ? `${id}-why` : undefined}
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
              {!form && fieldsWhy && a.form[fieldsWhy]}
            </p>
          </>
        }
      </section>
      {continued && (
        // Step 2 keeps its look once the link is made, with every control off (FID-775).
        <section class={`${stepSection} ${form ? "" : lastStep}`} aria-labelledby={`${id}-create`}>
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
                    disabled={form !== undefined}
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
              value={form ? (link?.name ?? name) : name}
              disabled={form !== undefined}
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
            disabled={draft.why !== "" || form !== undefined}
            aria-describedby={draft.why && !form ? `${id}-create-why` : undefined}
            onClick={() => draft.why === "" && create(draft.fields, pick)}
          >
            {t.send.continue}
          </Button>
          {/* Always there, so a screen reader announces why step 2's Continue turned off, as when A group is picked with a file field in the form. */}
          <p id={`${id}-create-why`} class={`mt-2 empty:sr-only ${caption}`} role="status">
            {!form && draft.why && a.form[draft.why]}
          </p>
        </section>
      )}
      {form && link && (
        <section class={`${stepSection} ${lastStep}`} aria-labelledby={`${id}-link`}>
          <p class={stepLabel}>{step(3)}</p>
          <h2 ref={linkHeading} id={`${id}-link`} class={stepHeading}>
            {a.linkLabel}
          </h2>
          <ul class="m-0 mt-4 list-none p-0">
            <li class="min-w-0">
              <RequestLink
                key={link.key}
                linkKey={link.key}
                name={link.name}
                group={link.group}
                fields={form.fields}
                shown={shown}
                preview={preview}
                onStatus={report}
                onBlocked={block}
              />
            </li>
          </ul>
          {done ? (
            <Button type="button" className="mt-4" onClick={askAgain}>
              {link.group ? a.group.again : a.askAgain}
            </Button>
          ) : (
            <p class={`mt-3 mb-0 ${caption}`}>{link.group ? a.group.keepOpen : a.keepOpen}</p>
          )}
        </section>
      )}
    </Page>
  );
}
