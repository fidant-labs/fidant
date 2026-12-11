// One request link's card on the Request a file page (decisions 0063, 0074 and 0112): it makes the
// request, shows its link, and waits on it for a sender with the receive page, which it holds.
//
// - The card makes the request when it mounts, so never during prerender: a fresh link ID and a
//   non-extractable ECDH key pair, whose public key is the link's fragment. The link holds no
//   secret, and the fields aren't in it: they stay with the request. It lives only in this tab's
//   memory, so closing or reloading the tab, or the card going, ends it.
// - The card shows the link as text with a Copy button, not as a link: following it would leave
//   the page and lose the request.
// - The card owns the pin (@fidant/transfer/request-pin, decision 0107): the sender key of the
//   pairing whose answer the page first accepts, by itself for one under the cap (decision 0121)
//   or when the recipient presses Receive for a larger one, is the only one it pairs with from then
//   on, across rejoins and takeovers; any other is refused unanswered, until the
//   recipient asks to wait for a new sender, which clears it. Before that, every pairing's key is
//   taken. The pin lives only in memory.
// - The optional fingerprint field compares what the recipient pastes with the fingerprint of the
//   current sender's key, the pinned one once there is a pin, and while it is typed but isn't the
//   whole right one, the page takes nothing and Receive stays off.
// - A Safety-number link (decision 0120) reports each connection's number to the page, which asks
//   in its one dialog whether the sender sees the same. Until the requester says "It matches" for
//   the current sender key, or the typed fingerprint matches, the page takes nothing and Receive,
//   Download and Show stay off. The card says what was answered, and Compare number asks again.
// - Once neither holds the answer back, one under the cap is taken without a click (decision 0121).
// - Once the file or text has arrived, the request is used: the receive page closes its socket and
//   never joins again.
// - A group request (decision 0108) has no pin and no fingerprint field. The card holds a receive
//   page for each pairing in flight, up to MAX_GROUP_PAIRINGS, and one more parked while groupWaits
//   says one more pairing fits (decision 0118 point 4): when the parked one pairs, the card parks a
//   new one, and drops each when its pairing ends. Each takes its submission without a click, and
//   the card lists the submissions as plain text, each sender's name marked as not verified, and
//   each file by its name and size with a Download button: nothing reaches the disk until it is
//   pressed (decision 0116). Stop, which asks first, unmounts every receive page, which closes its
//   socket for good, and so does a full link (group-full.ts: the link's own `max` submissions, or the
//   tab's group links holding more than TAB_FULL_BYTES of files) once its pairings in flight ended.
//   A delivered pairing's socket closes by itself once its sender lets go (decision 0124).
//   All group cards share one memory ceiling, MAX_GROUP_TAB_BYTES (decision 0122): each writes its
//   files and reservations to the page's `tab`, and parks only while the tab has room. A card
//   that stopped for the tab stays stopped. The submissions live only in this tab's memory, and
//   Remove frees them.
// - Remove, on every card, waiting or done, drops the card with no confirm, as on the send page:
//   its receive page unmounts and closes its socket, so the link stops working.
//
// The request link and the sender's key are never logged or sent anywhere by this card; the
// receive page joins with the link ID only.

import type { Field } from "@fidant/transfer/form";
import { groupWaits, MAX_GROUP_TAB_BYTES } from "@fidant/transfer/group-caps";
import { createRequest, keyFingerprint, type Request } from "@fidant/transfer/request";
import {
  fingerprintResult,
  holdsFile,
  type NumberCheck,
  numberMatched,
  takesSender,
} from "@fidant/transfer/request-pin";
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "#components/icons";
import { Button } from "#components/ui/button";
import { Card, CardContent } from "#components/ui/card";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { useI18n } from "../i18n/I18n.tsx";
import type { TransferStatus } from "../lib/favicon.ts";
import { formatBytes } from "../lib/format.ts";
import { SaveLink } from "../receive/ReceivedItem.tsx";
import { ReceivePage, type ReceiveRequest, type Submission } from "../receive/ReceivePage.tsx";
import { field, SwapLabel, subHeading, useCopyNote } from "../ui.tsx";
import { filesBytes, groupFull, groupPages, pairingBytes } from "./group-full.ts";
import type { RequestPreview, TabBytes } from "./RequestPage.tsx";

const caption = "text-[0.9rem] text-muted-foreground";
/** The emerald of a match, at 4.5:1 or more on the page in both themes, as the receive page's done line. */
const matchColor = "text-emerald-700 dark:text-emerald-400";

/** The dev panel's request: a fixed example link, with no keys, that never joins. */
const PREVIEW_REQUEST: Request = {
  linkId: "preview",
  keys: {} as CryptoKeyPair,
  publicKey: "",
  url: `https://fidant.se/s/preview#${"B".repeat(87)}`,
};

/** The ID of a card's safety-number check in the page's dialog, and of its status line, which takes focus after an answer. */
export const checkId = (key: number) => `request-${key}`;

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
  onTab,
  onNumber,
  onCompare,
  onStatus,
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
  /** This card's entry in `tab` changed or went. */
  onTab(): void;
  /** A Safety-number link's connection reports its number, or undefined once it ended. */
  onNumber(link: number, key: string, number: string | undefined): void;
  /** Compare number: asks again in the page's dialog. */
  onCompare(link: number): void;
  /**
   * "active" from the moment the card holds a request until its file or text has arrived, or a
   * group's collecting ended, since closing the tab loses the request; "done" after that.
   */
  onStatus(key: number, status: TransferStatus): void;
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
  const groupRequests = useRef(new Map<number, ReceiveRequest>());
  // Stop collecting asks first, inline, since it can't be undone.
  const [confirming, setConfirming] = useState(false);
  const [status, setStatus] = useState<TransferStatus>("idle");
  const pinned = useRef<string | undefined>(undefined);
  const [senderKey, setSenderKey] = useState<string | undefined>(undefined);
  // Keyed to the sender key it was computed from, so a fingerprint never outlives its key.
  const [computed, setComputed] = useState<{ key: string; fingerprint: string } | undefined>();
  const [typed, setTyped] = useState("");
  const { note, copy } = useCopyNote();
  const nameRef = useRef<HTMLParagraphElement>(null);

  // Never during prerender, where effects don't run. One that lands after the card went is dropped.
  useEffect(() => {
    if (preview) {
      return;
    }
    let current = true;
    createRequest(location.origin).then(
      (request) => current && setMade(request),
      () => current && onBlocked(),
    );
    return () => {
      current = false;
    };
  }, []);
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
  // the pin is a ref, the rest are state setters, which never change, and a group's are kept by key.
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
  }, [made, group, check, fields, from, onNumber, linkKey]);
  const groupRequest = (key: number): ReceiveRequest | undefined => {
    if (!made) {
      return undefined;
    }
    let own = groupRequests.current.get(key);
    if (!own) {
      own = {
        linkId: made.linkId,
        keys: made.keys,
        fields,
        from,
        // No pin across submissions: each sender's key holds only for its own pairing. One that
        // lands after Stop still counts; once the card is gone, it has nowhere to land.
        onSubmission: (submission) => setSubmissions((list) => [...list, submission]),
        onPaired() {
          setPaired((list) => [...list, key]);
          setParkedKey(key + 1);
        },
        onEnded() {
          setPaired((list) => list.filter((each) => each !== key));
          groupRequests.current.delete(key);
        },
        onFailed() {
          setPaired((list) => list.filter((each) => each !== key));
          setFailedKey((first) => first ?? key);
        },
      };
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
  const holdFile = holdsFile(result, !check || numberMatched(numbers, senderKey)) || checking;
  // The check's line speaks only of the current sender key's verdict.
  const mine = check && numbers?.key === senderKey ? numbers : undefined;
  const numberText =
    mine?.said === true
      ? a.number.matched
      : mine?.said === false
        ? a.number.differed
        : mine?.number !== undefined
          ? a.number.unanswered
          : "";
  // Put off, or said to differ, while a connection is there to compare.
  const comparable =
    mine?.number !== undefined && (mine.said === false || (mine.said === undefined && mine.later));

  // Answering the number pins its sender key, so only Wait for a new sender lets another in (0120).
  const answered = check && numbers?.said !== undefined ? numbers.key : undefined;
  useEffect(() => {
    if (answered !== undefined) {
      pinned.current ??= answered;
    }
  }, [answered]);

  const latest = submissions.at(-1);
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
  const done = group ? stopped || (full && paired.length === 0) : status === "done";
  const ended = group && done;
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

  const resultText = result === "empty" || checking ? "" : a.fingerprint.results[result];
  // The send page's card (FID-775), as an item of step 3's list: the request's name, its link and
  // Copy, and in it what the receive page shows, field by field, then the fingerprint field or the
  // submissions.
  return (
    <li class="min-w-0" aria-labelledby={`${id}-name`}>
      <Card>
        <CardContent className="flex flex-col">
          {/* The kind as an icon; screen readers get its text after the name. */}
          <div class="flex items-center gap-2">
            <Icon name={group ? "users" : "user"} class="size-5 text-muted-foreground" />
            <p
              ref={nameRef}
              id={`${id}-name`}
              class="m-0 min-w-0 text-[1.05rem] font-semibold wrap-anywhere"
              translate={false}
              aria-describedby={done ? `${id}-ended` : undefined}
            >
              {name}
            </p>
            <span class="sr-only">{group ? a.form.whoGroup : a.form.whoOne}</span>
            {check && (
              <span class="text-[0.85rem] whitespace-nowrap text-muted-foreground">
                <span aria-hidden="true">· </span>
                {t.send.linkKind.check}
              </span>
            )}
          </div>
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
                request={group ? groupRequest(key) : request}
                holdFile={holdFile}
                preview={receivePreview}
                onStatus={setStatus}
                shown={shown}
              />
            ))}
          {check && (
            // Always there, so a screen reader hears each answer, and focus has a place after one.
            <p
              data-status={checkId(linkKey)}
              tabIndex={-1}
              class={`mt-3 mb-0 text-[0.9rem] outline-none empty:sr-only ${mine?.said === false ? "text-destructive" : mine?.said ? matchColor : "text-muted-foreground"}`}
              aria-live="polite"
            >
              {numberText}
            </p>
          )}
          {done && (
            <p id={`${id}-ended`} class="mt-3 mb-0 text-[0.9rem] text-muted-foreground">
              {group
                ? fullBy === "count"
                  ? a.group.full(max)
                  : fullBy === "tab" && !stopped
                    ? a.group.fullTab(formatBytes(MAX_GROUP_TAB_BYTES, lang))
                    : a.group.stopped
                : a.used}
            </p>
          )}
          {/* Always there on a group card, so a screen reader announces when it waits for room. */}
          {group && (
            <p class="mt-3 mb-0 text-[0.9rem] text-muted-foreground empty:sr-only" role="status">
              {noRoom && a.group.noRoom}
            </p>
          )}
          {/* Copy and Remove at the card's lower right, as on the send page. */}
          <div class="flex flex-row-reverse flex-wrap items-center gap-x-3 gap-y-2 pt-3">
            {comparable && (
              <Button
                type="button"
                aria-label={t.send.check.compareFor(name)}
                onClick={() => onCompare(linkKey)}
              >
                {t.send.check.compare}
              </Button>
            )}
            {!done && (
              <Button
                type="button"
                disabled={!made}
                aria-label={t.send.copyFor(name)}
                onClick={() => made && copy(made.url)}
              >
                <SwapLabel idle={a.copy} active={a.copyNote.copied} on={note === "copied"} />
              </Button>
            )}
            <Button
              type="button"
              variant="link"
              aria-label={t.send.removeFor(name)}
              data-remove={linkKey}
              // Focus moves to the next Remove button, so a held Enter would remove it too.
              onKeyDown={(event) => {
                if (event.repeat) {
                  event.preventDefault();
                }
              }}
              onClick={() => onRemove(linkKey)}
            >
              {t.send.remove}
            </Button>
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
            <section aria-labelledby={`${id}-submissions`} class="mt-6">
              <h3 id={`${id}-submissions`} class={subHeading}>
                {a.group.heading}
              </h3>
              <div class="flex flex-wrap items-center gap-3">
                <p class="m-0" role="status">
                  {latest && (
                    <span class="sr-only">{a.group.latest(latest.from || t.common.sender)} </span>
                  )}
                  {a.group.count(submissions.length, max)}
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
              <ol
                class="m-0 mt-4 flex list-none flex-col gap-4 p-0"
                translate={false}
                aria-labelledby={`${id}-submissions`}
              >
                {submissions.map((submission, i) => (
                  <li key={i} class="rounded-2xl border-2 border-border bg-card p-4">
                    <p class="m-0 mb-2 text-[0.85rem] font-medium text-muted-foreground wrap-anywhere">
                      {t.receive.from(submission.from || t.common.sender)}
                      <span aria-hidden="true"> · </span>
                      {t.receive.notVerified}
                    </p>
                    <dl class="m-0 flex flex-col gap-2">
                      {submission.items.map((item, j) => (
                        <div key={j}>
                          <dt class="font-semibold wrap-anywhere">{item.label}</dt>
                          {"blob" in item ? (
                            // The sender's file name, as plain text; saved only on a click (decision 0116 point 3).
                            <dd class="m-0 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                              <span class="flex min-w-0 flex-wrap gap-x-1.5">
                                <span class="wrap-anywhere">{item.name}</span>
                                <span aria-hidden="true">·</span>
                                <span class="text-muted-foreground">
                                  {formatBytes(item.size, lang)}
                                </span>
                              </span>
                              <SaveLink
                                blob={item.blob}
                                name={item.name}
                                label={t.receive.download}
                                auto={false}
                              />
                            </dd>
                          ) : (
                            <dd class="m-0 whitespace-pre-wrap wrap-anywhere">{item.text}</dd>
                          )}
                        </div>
                      ))}
                    </dl>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </CardContent>
      </Card>
    </li>
  );
}
