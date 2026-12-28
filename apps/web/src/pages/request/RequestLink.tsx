// One request link's card on the Request a file page: it makes the request (a fresh link ID and
// an ECDH key pair, in this tab's memory only), shows its link with Copy, and waits on it for a
// sender with the receive page it holds. The rules are the decisions': the link and the card 0063,
// 0084 and 0112, the held join 0074, the pin 0084 and 0107, the fingerprint 0084 and 0107, the
// safety number 0120, taking an answer without a click 0121, group requests 0108, 0116, 0118,
// 0122, 0124, 0138 and 0235, and answering late senders once a group link has closed 0227 and 0236.
//
// The request link and the sender's key are never logged or sent anywhere by this card; the
// receive page joins with the link ID only.

import { answerClosed } from "@fidant/transfer/closed-link";
import type { Field } from "@fidant/transfer/form";
import { groupWaits, MAX_GROUP_TAB_BYTES } from "@fidant/transfer/group-caps";
import { createRequest, keyFingerprint, type Request } from "@fidant/transfer/request";
import { fingerprintResult, holdsFile, type NumberCheck } from "@fidant/transfer/request-pin";
import type { ServerWatch } from "@fidant/transfer/server-watch";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "#components/icons";
import { Button, dropRepeat } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { ActivityButton, ActivityDialog } from "../../components/ActivityLog.tsx";
import { SwapLabel, useCopyNote } from "../../components/copy.tsx";
import { FormField } from "../../components/form.tsx";
import { ItemCard } from "../../components/ItemCard.tsx";
import { Hint } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import { type ActivityEvent, type ActivityLog, append, lineOf } from "../../lib/activity.ts";
import type { TransferStatus } from "../../lib/favicon.ts";
import { formatBytes } from "../../lib/format.ts";
import { type RequestReport, requestReporter } from "../../lib/request-activity.ts";
import { watched } from "../../lib/server-watch.ts";
import { writeSession } from "../../lib/session.ts";
import { defaultSignalingUrl, namedRelayUrls } from "../../lib/signaling-list.ts";
import { useAskFirst } from "../../lib/use-ask-first.ts";
import { ReceivePage, type ReceiveRequest, type Submission } from "../receive/ReceivePage.tsx";
import { holdsBack, type LinkPage, savedFile, type View } from "../receive/view.ts";
import { connectedAfter, fingerprintLine } from "./fingerprint-line.ts";
import { filesBytes, groupFull, groupPages, pairingBytes } from "./group-full.ts";
import type { RequestPreview, TabBytes } from "./RequestPage.tsx";
import { Submissions } from "./Submissions.tsx";

/** The dev panel's request: a fixed example link, with no keys, that never joins. */
const PREVIEW_REQUEST: Request = {
  linkId: "preview",
  keys: {} as CryptoKeyPair,
  publicKey: "",
  url: `https://fidant.se/s/preview#${"B".repeat(87)}`,
};

/** The ID of a card's safety-number check in the page's dialog, and of its status line, which takes focus after an answer. */
export const checkId = (key: number) => `request-${key}`;

/** The ID of a card's name. */
export const nameId = (key: number) => `request-name-${key}`;

export function RequestLink({
  linkKey,
  name,
  group,
  max,
  check,
  numbers,
  fields,
  from,
  shown,
  preview,
  tab,
  tabFiles,
  answers,
  onTab,
  server,
  onNumber,
  onUnpinned,
  onCompare,
  onStatus,
  onBar,
  onUnsaved,
  onBlocked,
  onRemove,
}: {
  /** The page's key for this link, passed back with each status. */
  linkKey: number;
  /** The link's name, only ever on this page. */
  name: string;
  group: boolean;
  /** A group link stops collecting at this many submissions (decision 0138). */
  max: number;
  /** A one-person link that asks for the safety number (decision 0120). */
  check: boolean;
  /** A Safety-number link's check, which the page keeps. */
  numbers: NumberCheck | undefined;
  /** The form's fields, which travel only over the channel, never in the link. */
  fields: Field[];
  /** The requester's name, "" without one, which travels with the fields (decision 0145). */
  from: string;
  /** False while another page is showing and this one is kept hidden. */
  shown: boolean;
  /** The card's state under an example link that makes no request. Only the dev panel (src/dev) passes it. */
  preview?: RequestPreview | undefined;
  /** Each group card's files and reservations by key, which every group card writes as it renders. */
  tab: Map<number, TabBytes>;
  /** The bytes of files every group card in the tab holds. */
  tabFiles: number;
  /** Whether this card, once its group link has closed, may hold a join to tell late senders so (decision 0227). */
  answers: boolean;
  /** This card's entry in `tab` changed or went. */
  onTab(): void;
  /** Told while a receive page here waits without the server. */
  server: ServerWatch;
  /** A Safety-number link's connection reports its number, or undefined once it ended. */
  onNumber(link: number, key: string, number: string | undefined): void;
  /** A one-person link's pin was cleared, so any sender may come next. */
  onUnpinned(link: number): void;
  /** Compare number: asks again in the page's dialog. */
  onCompare(link: number): void;
  /**
   * "active" from the moment the card holds a request until its file or text has arrived, or a
   * group's collecting ended, since closing the tab loses the request; "done" after that.
   */
  onStatus(key: number, status: TransferStatus): void;
  /** What a receive page here adds to the page's one bottom bar, by its key in this card, and undefined once it goes. */
  onBar(link: number, page: number, bar: LinkPage | undefined): void;
  /** Whether a link that is done still has a file to download. */
  onUnsaved(link: number, unsaved: boolean): void;
  /** Making the request failed: this browser can't. */
  onBlocked(): void;
  /** Remove was pressed: the page drops this card. */
  onRemove(key: number): void;
}) {
  const { t, lang } = useI18n();
  const a = t.request;
  const id = useId();
  const [made, setMade] = useState<Request | undefined>(undefined);
  // A group request's submissions, in the order they came, and whether it stopped collecting.
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [stopped, setStopped] = useState(false);
  // Stopped for good because the tab's group links held as much as they may (decision 0122 point 5).
  const [tabFull, setTabFull] = useState(false);
  // A group request's receive pages by key: those paired, in the order they paired, and the parked one.
  const [paired, setPaired] = useState<number[]>([]);
  const [parkedKey, setParkedKey] = useState(0);
  // The page that ended with a problem every later pairing would meet: it stays, and none parks again.
  const [failedKey, setFailedKey] = useState<number | undefined>(undefined);
  const groupRequests = useRef(
    new Map<number, { request: ReceiveRequest; onReport(report: RequestReport): void }>(),
  );
  const listed = useRef(new Map<string, string>());
  // Stop collecting asks first, inline, since it can't be undone.
  const [confirming, setConfirming] = useState(false);
  const [status, setStatus] = useState<TransferStatus>("idle");
  // What a one-person link's receive page shows.
  const [view, setView] = useState<View | undefined>(undefined);
  const [senderKey, setSenderKey] = useState<string | undefined>(undefined);
  // Keyed to the sender key it was computed from, so a fingerprint never outlives its key.
  const [computed, setComputed] = useState<{ key: string; fingerprint: string } | undefined>();
  const [typed, setTyped] = useState("");
  const [log, setLog] = useState<ActivityLog>([]);
  const [logOpen, setLogOpen] = useState(false);
  const add = (event: ActivityEvent) => {
    const line = lineOf(event, Date.now());
    setLog((lines) => append(lines, line));
  };
  const [connected, setConnected] = useState(false);
  const [onReport] = useState(() => {
    const report = requestReporter(setLog);
    return watched(server, (event) => {
      report(event);
      setConnected((was) => connectedAfter(event, was));
    });
  });
  // A group's senders by public key, numbered in the order they first sent it, only for its log.
  const senders = useRef(new Map<string, number>());
  const numberOf = (key: string) => {
    const number = senders.current.get(key) ?? senders.current.size + 1;
    senders.current.set(key, number);
    return number;
  };
  const { note, copy } = useCopyNote();
  const nameRef = useRef<HTMLParagraphElement>(null);

  // Never during prerender, where effects don't run. One that lands after the card went is dropped.
  useEffect(() => {
    if (preview) {
      return;
    }
    let current = true;
    createRequest(location.origin).then(
      (request) => {
        if (current) {
          setMade(request);
          add("created");
        }
      },
      () => current && onBlocked(),
    );
    return () => {
      current = false;
    };
  }, []);
  // The relay grant the receive page kept for this link goes with the card.
  useEffect(() => () => made && writeSession(`grant:${made.linkId}`, undefined), [made]);
  // Each dev panel state replaces the card's state in place.
  useEffect(() => {
    if (!preview) {
      return;
    }
    setMade(PREVIEW_REQUEST);
    setSubmissions(preview.submissions ?? []);
    setStopped(preview.stopped ?? false);
    setConfirming(preview.confirming ?? false);
    setTyped(preview.typed ?? "");
    setSenderKey(preview.sender && "preview");
    setConnected(preview.view?.s === "offer" || preview.view?.s === "receiving");
    setComputed(preview.sender ? { key: "preview", fingerprint: preview.sender } : undefined);
  }, [preview]);

  // A dev panel state with no receive view of its own shows the receive page waiting, as live.
  const receivePreview = useMemo(
    () =>
      preview &&
      (preview.view ? preview : { ...preview, view: { s: "connecting", waiting: true } as const }),
    [preview],
  );

  // A receive page starts with the request it was mounted with, so it must not change under it:
  // its callbacks are state setters, which never change, and a group's are kept by key.
  const request = useMemo<ReceiveRequest | undefined>(() => {
    if (!made || group) {
      return undefined;
    }
    return {
      linkId: made.linkId,
      keys: made.keys,
      fields,
      from,
      number: check,
      onNumber: (key, number) => onNumber(linkKey, key, number),
      onSenderKey(key) {
        setSenderKey(key);
        if (key === undefined) {
          onUnpinned(linkKey);
        }
      },
    };
  }, [made, group, check, fields, from, onNumber, onUnpinned, linkKey]);
  const groupRequest = (key: number) => {
    if (!made) {
      return undefined;
    }
    let own = groupRequests.current.get(key);
    if (!own) {
      const onReport = watched(server, requestReporter(setLog, numberOf));
      const request: ReceiveRequest = {
        linkId: made.linkId,
        keys: made.keys,
        fields,
        from,
        listed: listed.current,
        // No pin across submissions: each sender's key holds only for its own pairing. One that
        // lands after Stop still counts; once the card is gone, it has nowhere to land.
        onSubmission: (submission) => setSubmissions((list) => [...list, submission]),
        onPaired() {
          setPaired((list) => [...list, key]);
          setParkedKey(key + 1);
        },
        onEnded(end) {
          onReport({ type: "over", end });
          setPaired((list) => list.filter((each) => each !== key));
          groupRequests.current.delete(key);
        },
        onFailed() {
          setPaired((list) => list.filter((each) => each !== key));
          setFailedKey((first) => first ?? key);
        },
      };
      own = { request, onReport };
      groupRequests.current.set(key, own);
    }
    return own;
  };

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
  const holdFile =
    holdsFile(result, check ? { check: numbers, key: senderKey } : undefined) || checking;
  // The check's line speaks only of the current sender key's verdict.
  const mine = check && numbers?.key === senderKey ? numbers : undefined;
  // Once the answer is in, its connection is gone, and no new number comes on a used link.
  const late =
    numbers?.lastCheck !== "differed"
      ? undefined
      : view?.s === "receiving"
        ? a.number.differedArriving
        : view?.s === "done"
          ? [
              holdsBack({ view, held: true }) && a.number.differedArrived,
              a.number.differedTalk,
              savedFile(view) && a.number.differedSaved,
            ]
              .filter(Boolean)
              .join(" ")
          : undefined;
  // Put off, or said to differ, while a connection is there to compare.
  const comparable =
    mine?.number !== undefined && (mine.said === false || (mine.said === undefined && mine.later));
  // Each names only what is on the card: an attempt that ended says itself what to press.
  const differed =
    view?.s === "declined" || view?.s === "refused" || view?.s === "failed"
      ? ""
      : comparable
        ? `${result === "match" ? a.number.differedMatch : a.number.differed} ${view?.s === "offer" ? a.number.compareOrDecline : a.number.compareAgain}`
        : a.number.differedGone;
  const numberText =
    mine?.said === true
      ? a.number.matched
      : (late ??
        (mine?.said === false ? differed : mine?.number !== undefined ? a.number.unanswered : ""));

  // Before the receive page's own effects, in which it takes what the answer lets through.
  useLayoutEffect(() => {
    if (numbers?.said !== undefined) {
      add(numbers.said ? "confirmed" : "differed");
    }
  }, [numbers?.key, numbers?.said]);

  // Answering the number pins its sender key (the receive page's `pin`).
  const answered = check && numbers?.said !== undefined ? numbers.key : undefined;

  const fullBy = groupFull(submissions, tabFull ? Infinity : tabFiles, max);
  const full = fullBy !== "";
  // A link stopped for the tab stays stopped, also once a Remove frees room. One the user stopped
  // keeps saying so.
  useEffect(() => {
    if (group && !stopped && fullBy === "tab") {
      setTabFull(true);
    }
  }, [group, stopped, fullBy]);
  // A group request is done once it stopped collecting, or is full and its pairings in flight ended.
  const done = group
    ? stopped || (full && paired.length === 0)
    : status === "done" || status === "unsaved";
  const ended = group && done;
  // A matching fingerprint lets an answer through without the number, so a check cut off says nothing more.
  const lastCheck =
    (done || result === "match") && numbers?.lastCheck === "cut" ? undefined : numbers?.lastCheck;
  // The memory each pairing reserves, and the other group cards' files and reservations. A full
  // link parks nothing more.
  const unit = pairingBytes(fields);
  let others = 0;
  for (const [key, each] of tab) {
    others += key === linkKey ? 0 : each.held;
  }
  // A group's receive pages: each pairing in flight, and one parked while one more pairing fits.
  const pages = !made
    ? []
    : !group
      ? [0]
      : groupPages(submissions, paired, parkedKey, full ? Infinity : others, unit, max, failedKey);
  const files = filesBytes(submissions);
  const parked = failedKey === undefined ? pages.length - paired.length : 0;
  const held = files + (ended ? 0 : (paired.length + parked) * unit);
  // Nothing parked only for want of room in the tab, not for its own caps (decision 0122 point 4).
  const noRoom =
    group &&
    made &&
    !done &&
    !full &&
    failedKey === undefined &&
    parked === 0 &&
    groupWaits(submissions.length, paired.length, files, 0, max);
  // ponytail: written during render, so a card that renders later in the same flush sees this
  // card's new reservation before it parks; that relies on Preact rendering every card of a flush
  // synchronously, in order. Move the parking decision up to RequestPage if that ever changes.
  if (group) {
    tab.set(linkKey, { files, held });
  }
  useEffect(() => {
    if (group) {
      onTab();
    }
  }, [group, files, held]);
  useEffect(
    () => () => {
      tab.delete(linkKey);
      onTab();
    },
    [],
  );
  useEffect(
    () => onStatus(linkKey, done ? "done" : preview ? "idle" : "active"),
    [onStatus, linkKey, done, preview],
  );

  const fileLeft = group
    ? submissions.some(({ items }) => items.some((item) => "blob" in item && !item.saved))
    : status === "unsaved";
  const unsaved = done && fileLeft;
  useEffect(() => onUnsaved(linkKey, unsaved), [onUnsaved, linkKey, unsaved]);
  // Remove asks first while the card holds the only copy of a file (decision 0243).
  const remove = useAskFirst(fileLeft, () => onRemove(linkKey));
  const removing = remove.asking;

  // Stopping took the receive pages away, and each said how its connection ended as it went.
  useEffect(() => {
    if (ended && !preview) {
      add("closed");
    }
  }, [ended]);

  useEffect(
    () =>
      ended && answers && made && !preview
        ? answerClosed({
            request: made,
            listed: listed.current,
            signalingUrl: defaultSignalingUrl(),
            relayUrls: namedRelayUrls(),
          })
        : undefined,
    [ended, answers, made, preview],
  );

  // Stopping, or the last submission, removed the Stop collecting controls, which may have had
  // focus; the card's name, described by the ended text, then takes it. Focus elsewhere stays.
  useEffect(() => {
    const own = nameRef.current;
    if (ended && own && (document.activeElement ?? document.body) === document.body) {
      own.tabIndex = -1;
      own.focus();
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

  const line = fingerprintLine(result, connected);
  const resultText = line === "empty" || checking ? "" : a.fingerprint.results[line];
  // The send page's card (FID-775), as an item of step 3's list: the request's name, its link and
  // Copy, and in it what the receive page shows, field by field, then the fingerprint field or the
  // submissions.
  return (
    <li
      class="min-w-0 scroll-mt-[calc(5rem+var(--lost-room,0rem))]"
      aria-labelledby={nameId(linkKey)}
    >
      {/* The kind as an icon; screen readers get its text after the name. */}
      <ItemCard
        icon={
          <Icon name={group ? "users" : "user"} class="size-5 flex-none text-muted-foreground" />
        }
        title={
          <>
            <p
              ref={nameRef}
              id={nameId(linkKey)}
              class="m-0 min-w-0"
              translate={false}
              aria-describedby={done ? `${id}-ended` : undefined}
            >
              {name}
            </p>
            <span class="sr-only">{group ? a.form.whoGroup : a.form.whoOne}</span>
            {check && (
              <span class="text-[0.85rem] font-normal whitespace-nowrap text-muted-foreground">
                <span aria-hidden="true">· </span>
                {t.send.linkKind.check}
              </span>
            )}
          </>
        }
        aside={
          log.length > 0 && <ActivityButton name={name} log={log} onOpen={() => setLogOpen(true)} />
        }
        asideOver={!done && note !== "failed"}
        actions={
          // One button for both, so it keeps the focus when Remove asks.
          <Button
            variant="ghost"
            size={removing ? "sm" : "icon"}
            aria-label={removing ? undefined : t.send.removeFor(name)}
            aria-describedby={removing ? `${nameId(linkKey)} ${id}-lost` : undefined}
            data-remove={linkKey}
            // Focus moves to the next Remove button, so a held Enter would remove it too.
            onKeyDown={dropRepeat}
            ref={remove.button}
            onClick={remove.onClick}
          >
            {removing ? t.openTransfer.clearAnyway : <Icon name="x" />}
          </Button>
        }
      >
        <p id={`${id}-lost`} class="m-0 mt-1 text-[0.9rem] empty:sr-only" role="status">
          {removing && t.openTransfer.unsaved.request}
        </p>
        {!done && (
          // Text, not a link: following it would leave this page and end the request.
          <output
            class={`mt-0.5 block font-mono text-[0.7rem] text-muted-foreground select-all ${note === "failed" ? "wrap-anywhere" : "truncate"}`}
            aria-label={a.linkFor(name)}
          >
            {made ? made.url : a.making}
          </output>
        )}
        {!ended &&
          pages.map((key) => (
            <ReceivePage
              key={key}
              {...(group ? groupRequest(key) : { request, onReport })}
              holdFile={holdFile}
              differed={numbers?.lastCheck === "differed"}
              pin={answered}
              matched={numbers?.said === true}
              preview={receivePreview}
              onStatus={setStatus}
              onBar={(bar) => {
                setView(group ? undefined : bar?.view);
                onBar(linkKey, key, bar);
              }}
              shown={shown}
            />
          ))}
        {check && (
          // As on the send page's card: apart from the answer, so a new sender doesn't take it away.
          <p
            id={`${id}-warning`}
            class={`mt-3 mb-0 flex items-center gap-1.5 text-[0.9rem] empty:sr-only ${lastCheck === "differed" ? "text-destructive" : ""}`}
            role="status"
          >
            {lastCheck === "differed" ? (
              <>
                <Icon name="alert" />
                <span>{t.send.check.mismatched}</span>
              </>
            ) : (
              lastCheck && t.send.check.cut
            )}
          </p>
        )}
        {check && (
          // Always there, so a screen reader hears each answer, and focus has a place after one.
          <p
            data-status={checkId(linkKey)}
            aria-describedby={lastCheck && `${id}-warning`}
            tabIndex={-1}
            class={`mt-3 mb-0 text-[0.9rem] outline-none empty:sr-only ${mine?.said ? "text-success" : "text-muted-foreground"}`}
            aria-live="polite"
          >
            {numberText}
          </p>
        )}
        {done && (
          <Hint id={`${id}-ended`} class="mt-3 mb-0">
            {group
              ? fullBy === "count"
                ? a.group.full(max)
                : fullBy === "tab" && !stopped
                  ? a.group.fullTab(formatBytes(MAX_GROUP_TAB_BYTES, lang))
                  : a.group.stopped
              : a.used}
            {ended && answers && ` ${a.group.tells}`}
          </Hint>
        )}
        {/* Always there on a group card, so a screen reader announces when it waits for room. */}
        {group && (
          <Hint class="mt-3 mb-0 empty:sr-only" role="status">
            {noRoom && a.group.noRoom}
          </Hint>
        )}
        {/* Copy at the card's lower right, as on the send page. */}
        <div class="flex flex-row-reverse flex-wrap items-center gap-x-3 gap-y-2 pt-3 empty:hidden">
          {comparable && (
            <Button aria-label={t.send.check.compareFor(name)} onClick={() => onCompare(linkKey)}>
              {t.send.check.compare}
            </Button>
          )}
          {!done && (
            <Button
              disabled={!made}
              aria-label={t.send.copyFor(name)}
              onClick={() => made && copy(made.url)}
            >
              <SwapLabel idle={a.copy} active={a.copyNote.copied} on={note === "copied"} />
            </Button>
          )}
          {!done && (
            <span
              class={`text-[0.85rem] text-muted-foreground ${note === "copied" ? "sr-only" : ""}`}
              role="status"
            >
              {note && a.copyNote[note]}
            </span>
          )}
        </div>
        {/* A group request has no fingerprint field (decision 0108). */}
        {!group && (
          <FormField class="mt-6">
            <Label htmlFor={`${id}-fingerprint`}>{a.fingerprint.label}</Label>
            <Input
              id={`${id}-fingerprint`}
              name="fingerprint"
              type="text"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellcheck={false}
              mono
              value={typed}
              onInput={(event) => setTyped(event.currentTarget.value)}
              aria-invalid={result === "no-match" ? "true" : "false"}
              aria-describedby={`${id}-help ${id}-result`}
            />
            <Hint id={`${id}-help`} class="m-0">
              {a.fingerprint.help}
              {!check && ` ${a.fingerprint.helpTake}`}
            </Hint>
            {/* Always there, so a screen reader announces each result as it changes. */}
            <p
              id={`${id}-result`}
              data-holds={holdsFile(result) || undefined}
              class={`m-0 text-[0.9rem] empty:sr-only ${result === "no-match" ? "text-destructive" : line === "match" ? "text-success" : "text-muted-foreground"}`}
              aria-live="polite"
            >
              {resultText}
            </p>
          </FormField>
        )}
        {group && (
          <Submissions
            id={id}
            submissions={submissions}
            max={max}
            done={done}
            confirming={confirming}
            onConfirm={confirm}
            onSaved={(i, j) =>
              setSubmissions((list) =>
                list.map((submission, at) =>
                  at === i
                    ? {
                        ...submission,
                        items: submission.items.map((item, n) =>
                          n === j && "blob" in item ? { ...item, saved: true } : item,
                        ),
                      }
                    : submission,
                ),
              )
            }
            onStop={() => {
              setStopped(true);
              setConfirming(false);
            }}
          />
        )}
      </ItemCard>
      <ActivityDialog
        name={name}
        log={logOpen && shown ? log : undefined}
        onClose={() => setLogOpen(false)}
      />
    </li>
  );
}
