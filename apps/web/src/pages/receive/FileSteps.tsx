// The receive page's steps around the offered file or secret: the offer, the save dialog, the
// transfer and what arrived.

import { type Field, singleField } from "@fidant/transfer/form";
import type { OpenPath } from "@fidant/transfer/peer";
import type { ComponentChildren } from "preact";
import type { Dispatch, StateUpdater } from "preact/hooks";
import { Icon } from "#components/icons";
import { Button } from "#components/ui/button";
import { Direct, type DirectState } from "../../components/Direct.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import { formatBytes, formatProgress, formatTimeLeft } from "../../lib/format.ts";
import { BLOB_WARN_BYTES, canPickSaveFile } from "../../lib/sink.ts";
import { hint, PathLine } from "../../ui.tsx";
import { SaveLink, ShownText } from "./ReceivedItem.tsx";
import {
  fileBox,
  fromLabel,
  type HeadingTag,
  headingClass,
  type Offer,
  stage,
  type View,
} from "./view.ts";

/** The emerald the bottom bar turns once the file has arrived, at 4.5:1 or more on the page in both themes. */
const doneColor = "text-emerald-700 dark:text-emerald-400";

type FileView = Extract<View, { offer: Offer }>;

/** What the page gives each of the four steps alike. */
type FileStepProps = {
  heading: HeadingTag;
  /** A request's form, when the page waits on one. */
  fields: readonly Field[] | undefined;
  /** The page takes the whole bundle into memory, and checks it there. */
  memory: boolean;
  /** Opened from a link Fidant emailed. */
  emailed: boolean;
  path: OpenPath | undefined;
};

/** The frame each of the four steps fills with its part: who it comes from, the heading and how it travels. */
function FileStep({
  view,
  heading: Heading,
  fields,
  memory,
  emailed,
  path,
  children,
}: FileStepProps & { view: FileView; children: ComponentChildren }) {
  const { t } = useI18n();
  const { offer } = view;
  const state: DirectState =
    view.s === "offer" || view.s === "save" ? "ready" : view.s === "receiving" ? "active" : "done";
  const words = offer.text ? t.secret : t.receive;
  // The heading stays the same from the offer to done: the file's box and the bottom bar show
  // the status. Focus still moves to it on each step, so a screen reader hears the status too.
  const status =
    view.s === "receiving" ? words.receivingTitle : view.s === "done" ? words.doneTitle : "";
  return (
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
      <Heading class={headingClass[Heading]}>
        {(fields && singleField(fields)?.label) ??
          (memory ? t.receive.bundle.title : t.receive.sent.title)}
        {status && <span class="sr-only">: {status}</span>}
      </Heading>
      {children}
      {fields ? (
        path && <PathLine path={path} />
      ) : (
        <Trust>
          <Direct
            from={offer.from || t.common.sender}
            to={t.common.you}
            state={state}
            via={path === "relay" ? t.connection.relay.place : undefined}
          />
          <p class={hint}>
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
}

/**
 * The offered file, the same box on every step from the offer to done, as the send page keeps its
 * file box: its name and type on top, and under them whatever belongs to it right now.
 */
function OfferBox({
  view,
  fields,
  memory,
  children,
}: {
  view: FileView;
  /** A request's form, when the page waits on one, whose card is the box already. */
  fields: readonly Field[] | undefined;
  memory: boolean;
  children: ComponentChildren;
}) {
  const { t, lang } = useI18n();
  const { offer } = view;
  // "Works once, while the sender stays connected" holds until the file is in; then it keeps its place, hidden.
  const untilDone = view.s === "done" ? "invisible" : "";
  // Every request's offer shows the total size and lists its form (decision 0114 point 4); a
  // one-field form's label is the heading already, so only a longer form lists them. Once done,
  // a streamed answer names its file as a send does (undefined), and a bundle in memory or a
  // sent bundle of several items lists its items (false).
  let head: ComponentChildren;
  if (fields && view.s !== "done") {
    head = (
      <>
        {fields.length > 1 && (
          <ul class="m-0 flex list-none flex-col gap-2 p-0">
            {fields.map((f, i) => (
              <li key={i} class="wrap-anywhere">
                <span class="text-muted-foreground">{t.request.form.kinds[f.kind]}:</span> {f.label}
              </li>
            ))}
          </ul>
        )}
        <p class="m-0 text-muted-foreground">{formatBytes(offer.size, lang)}</p>
      </>
    );
  } else if ((fields && memory) || (view.s === "done" && view.items)) {
    head = false;
  }
  return (
    <>
      <div class={`${fields ? "mt-3" : fileBox} flex flex-col gap-4`}>
        {/* In place of the file's name and type: a bundle's labels, or nothing once its items show. */}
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
        <div
          class={`${stage} ${offer.text || head === false ? "" : "border-t border-border pt-4"}`}
        >
          {children}
        </div>
      </div>
      {!fields && <p class={`-mt-2 ${hint} ${untilDone}`}>{t.receive.onceNotice}</p>}
    </>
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

export function OfferStep({
  view,
  holdFile,
  picking,
  onReceive,
  onDecline,
  ...file
}: FileStepProps & {
  view: Extract<View, { s: "offer" }>;
  holdFile: boolean;
  /** A save dialog or folder picker is open. */
  picking: boolean;
  onReceive(): void;
  onDecline(): void;
}) {
  const { t } = useI18n();
  const { memory } = file;
  const { offer } = view;
  return (
    <FileStep {...file} view={view}>
      <OfferBox view={view} fields={file.fields} memory={memory}>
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
      </OfferBox>
    </FileStep>
  );
}

export function SaveStep({
  view,
  picking,
  onSave,
  onStop,
  ...file
}: FileStepProps & {
  view: Extract<View, { s: "save" }>;
  /** A save dialog or folder picker is open. */
  picking: boolean;
  onSave(): void;
  onStop(): void;
}) {
  const { t } = useI18n();
  return (
    <FileStep {...file} view={view}>
      <OfferBox view={view} fields={file.fields} memory={file.memory}>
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
                : t.receive.sent.save(view.file ?? view.offer.name)}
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
      </OfferBox>
    </FileStep>
  );
}

export function ReceivingStep({
  view,
  ...file
}: FileStepProps & { view: Extract<View, { s: "receiving" }> }) {
  const { t, lang } = useI18n();
  const { offer } = view;
  return (
    <FileStep {...file} view={view}>
      <OfferBox view={view} fields={file.fields} memory={file.memory}>
        {offer.text ? (
          <p class="m-0 text-muted-foreground">{t.secret.receivingTitle}</p>
        ) : (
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
      </OfferBox>
    </FileStep>
  );
}

export function DoneStep({
  view,
  holdFile,
  setView,
  ...file
}: FileStepProps & {
  view: Extract<View, { s: "done" }>;
  holdFile: boolean;
  setView: Dispatch<StateUpdater<View>>;
}) {
  const { t, lang } = useI18n();
  const { offer } = view;
  const textBlob = offer.text ? view.blob : undefined;
  return (
    <FileStep {...file} view={view}>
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
            <p class={hint}>{t.secret.notSaved}</p>
          </>
        )
      ) : (
        <OfferBox view={view} fields={file.fields} memory={file.memory}>
          {view.items ? (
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
                        <span class="text-muted-foreground">{formatBytes(item.size, lang)}</span>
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
                          {view.folder ? t.receive.sent.savedInFolder : t.receive.savedWhereChosen}
                        </p>
                      )}
                    </div>
                  )}
                </section>
              ))}
            </div>
          ) : (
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
        </OfferBox>
      )}
    </FileStep>
  );
}
