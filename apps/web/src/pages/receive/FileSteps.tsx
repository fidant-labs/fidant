// The receive page's steps around the offered file or secret: the offer, the save dialog, the
// transfer and what arrived.

import { type Field, singleField } from "@fidant/transfer/form";
import type { OpenPath } from "@fidant/transfer/peer";
import { takesOffer } from "@fidant/transfer/receive-guards";
import type { ComponentChildren } from "preact";
import { type Dispatch, type StateUpdater, useId } from "preact/hooks";
import { Icon } from "#components/icons";
import { Button } from "#components/ui/button";
import { Direct, type DirectState } from "../../components/Direct.tsx";
import { PathLine } from "../../components/path.tsx";
import { StepActions } from "../../components/step.tsx";
import { Hint, StepLabel } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import { formatBytes, formatProgress, formatTimeLeft } from "../../lib/format.ts";
import { keepOpen } from "../../lib/keep-open.ts";
import { BLOB_WARN_BYTES, canPickSaveFile, filesGoTo } from "../../lib/sink.ts";
import { useStill } from "../../lib/use-still.ts";
import { Heading, ReceiveBox, Stage } from "./parts.tsx";
import { SaveLink, ShownText } from "./ReceivedItem.tsx";
import {
  type DoneItem,
  doneTitle,
  type HeadingTag,
  type Offer,
  secretsAlone,
  unreadableView,
  unsavedFiles,
  type View,
} from "./view.ts";

type FileView = Extract<View, { offer: Offer }>;

/** What the page gives each of the four steps alike. */
type FileStepProps = {
  heading: HeadingTag;
  /** A request's form, when the page waits on one. */
  fields: readonly Field[] | undefined;
  /** A group request's page, whose card lists the submission in place of these steps. */
  group: boolean;
  /** Opened from a link Fidant emailed. */
  emailed: boolean;
  path?: OpenPath | undefined;
  /** The route is direct, and so was every part taken so far. */
  straight?: boolean;
};

/** The frame each of the four steps fills with its part: who it comes from, the heading and how it travels. */
function FileStep({
  view,
  heading,
  fields,
  emailed,
  path,
  straight,
  describedBy,
  holdFile,
  children,
}: FileStepProps & {
  view: FileView;
  holdFile?: boolean;
  /** The ID of a line that a screen reader reads with the heading. */
  describedBy?: string | undefined;
  children: ComponentChildren;
}) {
  const { t } = useI18n();
  const { offer } = view;
  const state: DirectState =
    view.s === "offer" || view.s === "save" ? "ready" : view.s === "receiving" ? "active" : "done";
  // The heading stays the same from the offer to done: the file's box and the bottom bar show
  // the status. Focus still moves to it on each step, so a screen reader hears the status too.
  const status =
    view.s === "receiving"
      ? (offer.text ? t.secret : t.receive).receivingTitle
      : view.s === "done"
        ? doneTitle(t, view, holdFile)
        : "";
  const went = view.s === "done" && straight === true;
  return (
    <>
      {/* The sender's typed name stays at the top on every step, as the send page's step label
          does, and says on every step that nobody checked it: anyone with the link's page can
          type any name. Kept, hidden, without a name, so the page is the same shape for every
          sender. */}
      <StepLabel class={`wrap-anywhere ${offer.from ? "" : "invisible"}`}>
        <span>{t.receive.from(offer.from || t.common.sender)}</span>
        <span aria-hidden="true"> · </span>
        <span>{t.receive.notVerified}</span>
      </StepLabel>
      {/* A request's offer is headed with the requester's own label for it (decision 0107). */}
      <Heading level={heading} aria-describedby={describedBy}>
        {fields ? (singleField(fields)?.label ?? t.receive.bundle.title) : t.receive.sent.title}
        {status && <span class="sr-only">: {status}</span>}
      </Heading>
      {children}
      {fields ? (
        path && <PathLine path={path} straight={went} />
      ) : (
        <Trust>
          <Direct
            from={offer.from || t.common.sender}
            to={t.common.you}
            state={state}
            via={path === "relay" ? t.connection.relay.place : undefined}
          />
          {path && went ? (
            <PathLine path={path} straight />
          ) : (
            <Hint>
              {view.s === "offer" || view.s === "save"
                ? t.receive.offerCaption(offer.from)
                : view.s === "receiving"
                  ? t.receive.receivingCaption(keepOpen(t))
                  : t.receive.doneCaption}
            </Hint>
          )}
          <Encryption
            emailed={emailed}
            sha256={view.s === "done" && !offer.text ? view.sha256 : undefined}
          />
          {path && !went && <PathLine path={path} />}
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
  group,
  tipId,
  children,
}: {
  view: FileView;
  /** A request's form, when the page waits on one, whose card is the box already. */
  fields: readonly Field[] | undefined;
  group: boolean;
  /** The ID of the tip that Receive is described by. */
  tipId?: string;
  children: ComponentChildren;
}) {
  const { t, lang } = useI18n();
  const { offer } = view;
  const gotFile = view.s === "done" && secretsAlone(view) === 0;
  // "Works once, while the sender stays connected" holds until the file is in; then it keeps its place, hidden.
  const untilDone = view.s === "done" ? "invisible" : "";
  // Every request's offer shows the total size and lists its form (decision 0114 point 4); a
  // one-field form's label is the heading already, so only a longer form lists them. Once done,
  // a streamed answer of one item names its file as a send does (undefined), and any other lists
  // its items (false).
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
  } else if (group || (view.s === "done" && view.items)) {
    head = false;
  }
  return (
    <>
      <ReceiveBox inCard={fields !== undefined}>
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
        <Stage ruled={!offer.text && head !== false}>{children}</Stage>
      </ReceiveBox>
      {fields ? (
        gotFile && <Hint class="mt-3 mb-0">{t.receive.openTip}</Hint>
      ) : (
        <>
          {/* One tip before the file and one after, in the same cell, so nothing below them moves. */}
          <div class="-mt-2 mb-2 grid *:m-0 *:[grid-area:1/1]">
            <Hint id={tipId} class={view.s === "offer" ? "" : "invisible"}>
              {t.receive.offerTip}
            </Hint>
            {!offer.text && <Hint class={gotFile ? "" : "invisible"}>{t.receive.openTip}</Hint>}
          </div>
          <Hint class={`mt-0 ${untilDone}`}>{t.receive.onceNotice}</Hint>
        </>
      )}
    </>
  );
}

/**
 * How the file travels: the drawing, the sentence that says the same, and the connection line.
 * Set apart from the step's action so it reads as reassurance, not as more to do.
 */
function Trust({ children }: { children: ComponentChildren }) {
  return <div class="mt-8 rounded-xl bg-muted/50 p-4">{children}</div>;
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
  const id = useId();
  const { offer } = view;
  const { fields } = file;
  const files = fields?.filter((f) => f.kind === "file").length ?? 0;
  const folder = fields && filesGoTo(files, takesOffer(fields, offer)) === "folder";
  return (
    <FileStep {...file} view={view}>
      <OfferBox view={view} fields={fields} group={file.group} tipId={`${id}-tip`}>
        <div class="flex flex-col gap-3">
          <StepActions stack>
            <Button
              onClick={onReceive}
              disabled={holdFile}
              aria-describedby={folder ? `${id}-folder` : fields ? undefined : `${id}-tip`}
            >
              <Icon name="download" class="size-4" /> {t.receive.bundle.receive}
            </Button>
            <Button variant="ghost" onClick={onDecline} disabled={picking}>
              {t.receive.decline}
            </Button>
          </StepActions>
          {offer.size > BLOB_WARN_BYTES && !canPickSaveFile() && (
            <p class="m-0 text-muted-foreground">{t.receive.memoryWarning}</p>
          )}
          {folder && (
            <p id={`${id}-folder`} class="m-0 text-muted-foreground">
              {t.receive.bundle.folderNext}
            </p>
          )}
        </div>
      </OfferBox>
    </FileStep>
  );
}

export function SaveStep({
  view,
  holdFile,
  picking,
  onSave,
  onStop,
  ...file
}: FileStepProps & {
  view: Extract<View, { s: "save" }>;
  holdFile: boolean;
  /** A save dialog or folder picker is open. */
  picking: boolean;
  onSave(): void;
  onStop(): void;
}) {
  const { t } = useI18n();
  const id = useId();
  return (
    <FileStep {...file} view={view}>
      <OfferBox view={view} fields={file.fields} group={file.group}>
        <div class="flex flex-col gap-3">
          <StepActions stack>
            <Button
              wrap
              onClick={onSave}
              disabled={picking || holdFile}
              aria-describedby={`${id}-where`}
            >
              <Icon name="download" class="size-4" />{" "}
              {view.folder
                ? t.receive.sent.chooseFolder
                : t.receive.sent.save(view.file ?? view.offer.name)}
            </Button>
            <Button variant="ghost" onClick={onStop} disabled={picking}>
              {t.receive.sent.stop}
            </Button>
          </StepActions>
          <p id={`${id}-where`} class="m-0 text-muted-foreground">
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
  const { still, again } = useStill(view.bytes, offer.size);
  return (
    <FileStep {...file} view={view}>
      <OfferBox view={view} fields={file.fields} group={file.group}>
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
              {!still && view.left !== undefined && <span>{formatTimeLeft(view.left, lang)}</span>}
              {/* On a slow link every piece ends a standstill, so only the first is announced. */}
              <span class="empty:sr-only" role="status" aria-live={again ? "off" : "polite"}>
                {still && t.receive.stillTrying}
              </span>
            </div>
          </div>
        )}
      </OfferBox>
    </FileStep>
  );
}

/** Where the browser saved a file, with the `name` it got there when it isn't the sender's. */
function SavedWhere({ folder, name }: { folder?: true | undefined; name: string | undefined }) {
  const { t } = useI18n();
  if (name === undefined) {
    return folder ? t.receive.sent.savedInFolder : t.receive.savedWhereChosen;
  }
  return (
    <span class="wrap-anywhere">
      {folder ? t.receive.sent.savedInFolderAs : t.receive.savedWhereChosenAs}{" "}
      <q>
        <bdi dir="ltr">{name}</bdi>
      </q>
    </span>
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
  const id = useId();
  const { offer } = view;
  const textBlob = offer.text ? view.blob : undefined;
  const texts = (view.items ?? []).filter((item) => item.kind === "text");
  // A send has no labels, so several secrets are told apart by number.
  const labelOf = (item: DoneItem) =>
    item.label ||
    (!file.fields &&
      texts.length > 1 &&
      item.kind === "text" &&
      t.secret.numbered(texts.indexOf(item) + 1)) ||
    "";
  const unsaved = unsavedFiles(view);
  const inMemory = (view.items ?? []).filter((item) => item.kind === "file" && item.blob).length;
  const hidden = holdFile && view.items?.some((item) => item.kind !== "file" && item.blob);
  const untold = (extra?: string) =>
    view.untold && (
      <Hint id={`${id}-untold`} class={extra}>
        {t.receive.untold}
      </Hint>
    );
  return (
    <FileStep {...file} view={view} holdFile={holdFile} describedBy={view.untold && `${id}-untold`}>
      {textBlob ? (
        <>
          {holdFile ? (
            <p class="m-0 text-muted-foreground">{t.receive.held}</p>
          ) : (
            <>
              <ShownText
                blob={textBlob}
                onUnreadable={() => setView(unreadableView(view.untold))}
              />
              <Hint>{t.secret.notSaved(1)}</Hint>
            </>
          )}
          {untold()}
        </>
      ) : (
        <OfferBox view={view} fields={file.fields} group={file.group}>
          {view.items ? (
            <div class="flex flex-col gap-4">
              {!holdFile && (
                <p class="m-0 flex items-start gap-2 font-medium">
                  <Icon name="check" class="mt-0.5 size-5 flex-none text-success" />
                  {file.fields ? t.receive.bundle.verified : t.receive.sent.verified}
                </p>
              )}
              {hidden && <p class="m-0 text-muted-foreground">{t.receive.held}</p>}
              {inMemory > 0 && !holdFile && (
                <div class="grid font-medium *:m-0 *:[grid-area:1/1]">
                  {/* The longest texts, hidden, keep the height, so no button moves as it is pressed. */}
                  {[inMemory, 1].map((files, i) => (
                    <p key={i} class="invisible">
                      {t.receive.notSaved(files)}
                    </p>
                  ))}
                  <p role="status">
                    {unsaved > 0 ? t.receive.notSaved(unsaved) : t.receive.noneLeft}
                  </p>
                </div>
              )}
              {texts.length > 0 && !holdFile && (
                <Hint class="m-0">
                  {file.fields && !singleField(file.fields)
                    ? t.receive.bundle.answersNotSaved
                    : t.secret.notSaved(texts.length)}
                </Hint>
              )}
              {untold("m-0")}
              {view.items.map((item, i) => {
                const label = labelOf(item);
                const shown = item.kind === "file" || !holdFile;
                return !shown && !label ? null : (
                  <section key={i} class="flex flex-col gap-2 border-t border-border pt-4">
                    {label && (
                      <h3 id={`${id}-${i}`} class="m-0 text-base font-semibold wrap-anywhere">
                        {label}
                      </h3>
                    )}
                    {!shown ? null : item.kind !== "file" && item.blob ? (
                      <ShownText
                        blob={item.blob}
                        {...(label && { label, labelId: `${id}-${i}` })}
                      />
                    ) : (
                      <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <p class="m-0 flex min-w-0 flex-wrap gap-x-1.5">
                          <span class="wrap-anywhere">{item.name}</span>
                          <span aria-hidden="true">·</span>
                          <span class="text-muted-foreground">{formatBytes(item.size, lang)}</span>
                        </p>
                        {item.blob && holdFile ? (
                          <Button variant="outline" disabled>
                            {t.receive.download}
                          </Button>
                        ) : item.blob ? (
                          <SaveLink
                            blob={item.blob}
                            name={item.name}
                            label={t.receive.download}
                            auto={false}
                            saved={item.saved}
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
                            <SavedWhere folder={view.folder} name={item.savedAs} />
                          </p>
                        )}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          ) : (
            <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                {!holdFile && (
                  <p class="m-0 flex items-start gap-2 font-medium">
                    <Icon name="check" class="mt-0.5 size-5 flex-none text-success" />
                    {t.receive.verified}
                  </p>
                )}
                <p class={`mt-1 mb-0 text-muted-foreground ${holdFile ? "" : "pl-7"}`}>
                  {view.blob ? (
                    !holdFile && t.receive.autoDownload
                  ) : (
                    <SavedWhere name={view.savedAs} />
                  )}
                </p>
                {untold("mt-1 mb-0 pl-7")}
              </div>
              {view.blob &&
                (holdFile ? (
                  <Button variant="outline" disabled>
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
