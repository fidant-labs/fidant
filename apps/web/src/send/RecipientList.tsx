// One card per recipient (status, email, connection path, progress, link, copy and remove), and one
// dialog for the safety number, which names its recipient so the number is never read off the wrong card.
// The dialog stays on one recipient until that check is answered, put off or over, then opens afresh
// for the next, so a click meant for one check can never answer another. Its answer buttons stay dead
// for a moment after it shows a recipient, so a click already on its way cannot answer the new one.
//
// A link that couldn't connect directly while a relay is up asks the sender to allow our relay
// (decision 0036): the status line says so, and the button sits outside it, so a screen reader
// hears the sentence once. Focus stays where the sender has it.
//
// Only the status sentence, the email line, the safety number and the check's
// confirmation sit in live regions, so screen readers hear "Sending through
// Anna's link", "Email sent to a***@example.se" and so on, not every progress tick. Each status names the link or the masked
// address, not the person, because whoever opens a link may not be the person
// it was made for.

import { maskAddress } from "@fidant/protocol";
import {
  CHECK_ATTEMPTS,
  CHECK_DIFFERS,
  CHECK_EXPIRED,
  CHECK_LIMIT,
  CHECKSUM_MISMATCH,
  FILE_LOST,
  INTERRUPTED,
  RECIPIENT_OUTDATED,
  type Recipient,
  type RecipientStatus,
  SENDER_OUTDATED,
  TOO_SMALL_FOR_TEXT,
  unmarked,
} from "@fidant/transfer/sender-state";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button } from "#components/ui/button";
import { Card, CardContent } from "#components/ui/card";
import { useI18n } from "../i18n/I18n.tsx";
import type { Messages } from "../i18n/site-en.ts";
import { formatProgress } from "../lib/format.ts";
import { CheckNumber, Icon, PathNote, SwapLabel, useCopyNote } from "../ui.tsx";

const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

// How long a dialog shows a recipient before its answer buttons work: a click or tap already on its way
// to the previous check's button must not answer this one.
const ARM_MS = 500;

const STATUS_COLOR: Partial<Record<RecipientStatus, string>> = {
  failed: "text-destructive",
  declined: "text-muted-foreground",
};

// ponytail: fixed heights, measured at 390 px and 360 px in both languages, where a chat page's line takes two lines; a status longer than three lines outgrows them
const MIN_HEIGHT = {
  plain: { link: "min-h-55", chat: "min-h-64" },
  email: { link: "min-h-61", chat: "min-h-70" },
};

const STEPS = ["waiting", "checking", "opened", "receiving", "delivered"] as const;
type Step = (typeof STEPS)[number];

/**
 * Where a link is on its way to delivered: finished steps green, the current one dark, and the
 * receiving step filling up as the file goes. Opened covers connecting and the offer, which follow
 * each other within seconds; with a safety number the check comes first, so connecting counts as
 * checking there. A link that stopped on the way is red up to where it stopped; any other failed
 * link can be opened again, so it is back at waiting. Hidden from screen readers: the status sentence and the progress element
 * under it say the same. On a phone only the current step's name fits.
 */
function Steps({
  status,
  check,
  sent,
  stopped,
}: {
  status: RecipientStatus;
  check: boolean;
  /** The step a declined, interrupted or damaged transfer stopped at. */
  stopped: Step | undefined;
  /** How much of the file has gone, from 0 to 1. */
  sent: number;
}) {
  const { t } = useI18n();
  const steps = STEPS.filter((step) => check || step !== "checking");
  // Green as the bottom bar is once every link has delivered.
  const green = "bg-emerald-600";
  const done = status === "delivered";
  const now: Step =
    stopped ??
    (status === "connecting"
      ? check
        ? "checking"
        : "opened"
      : status === "offered"
        ? "opened"
        : status === "declined" || status === "failed"
          ? "waiting"
          : status);
  const at = steps.indexOf(now);
  return (
    <ol class="mt-2 mb-0 flex list-none gap-1 p-0 text-[0.75rem]" aria-hidden="true">
      {steps.map((step, i) => (
        <li key={step} class="min-w-0 flex-1">
          <span
            class={`block h-1 overflow-hidden rounded-full transition-colors ${stopped && i <= at ? "bg-destructive" : i < at || done ? green : i === at && step !== "receiving" ? "bg-primary" : "bg-border"}`}
          >
            {i === at && step === "receiving" && !stopped && (
              <span class={`block h-full ${green}`} style={{ width: `${sent * 100}%` }} />
            )}
          </span>
          <span
            class={`mt-1 flex whitespace-nowrap ${i === 0 ? "" : i === steps.length - 1 ? "justify-end" : "justify-center"} ${i === at ? "font-medium" : "text-muted-foreground max-sm:invisible"}`}
          >
            {t.send.steps[step]}
          </span>
        </li>
      ))}
    </ol>
  );
}

type StatusText = Messages["send"]["status"];

/** Where a card can post its link (decision 0032, "The post"), shared by every card. */
export type ChatPost = {
  /** The channel and workspace, as `#general (acme.slack.com)`. */
  where: string;
  /** The channel alone, as `#general`: the cards made for it are named after it (lib/chat.ts). */
  channel: string;
  /** The workspace, as `acme.slack.com`. */
  workspace: string;
  /** The chat still takes a post from this command: fewer than five so far, within 30 minutes. */
  open: boolean;
  /** Counts a post and sends it, resolving true once the chat took it; undefined when it takes no more. `lead` follows a mention of the sender where the chat has one. */
  send(text: string, lead: string): Promise<boolean> | undefined;
};

/** An open check: its number, the sender's own answer once given, and whether they put the dialog off with "Not now". */
export type CheckView = { number: string; said?: boolean; later?: boolean };

type Props = {
  recipients: readonly Recipient[];
  fileSize: number;
  statusText: StatusText;
  onRemove(linkId: string): void;
  /** The sender allows our relay for the asking link. */
  onAllow(linkId: string): void;
  /** Open checks by link ID. */
  checks: Readonly<Record<string, CheckView>>;
  /** Each answered request's key fingerprint, by link ID. */
  fingerprints: Readonly<Record<string, string>>;
  /** The sender said the numbers match, or differ. */
  onCheck(linkId: string, matches: boolean): void;
  /** The sender put the check's dialog off, or asked for it again. */
  onLater(linkId: string, later: boolean): void;
  /** False while the page is hidden: the dialog stays closed then. */
  visible: boolean;
  /** The page was opened from a chat: each link is copied and shared after a line that says it is live only. */
  chat: boolean;
  post?: ChatPost | undefined;
  /** The links made for the chat's channel. */
  channelLinks: ReadonlySet<string>;
  /** What the post says after its mention of the sender, as `shared a secret with Fidant:`. */
  postLead: string;
};

export function RecipientList({
  recipients,
  fileSize,
  statusText,
  onRemove,
  onAllow,
  checks,
  fingerprints,
  onCheck,
  onLater,
  visible,
  chat,
  post,
  channelLinks,
  postLead,
}: Props) {
  const { t } = useI18n();
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const unanswered = (r: Recipient) =>
    r.status === "checking" &&
    checks[r.linkId] !== undefined &&
    checks[r.linkId]?.said === undefined;
  // The check on screen, pinned: a newer or earlier-listed check waits until it has ended.
  const pinned = useRef<string | undefined>(undefined);
  const stillAsked = recipients.find((r) => r.linkId === pinned.current && unanswered(r));
  const asking =
    visible && stillAsked && !checks[stillAsked.linkId]?.later
      ? stillAsked
      : visible
        ? recipients.find((r) => unanswered(r) && !checks[r.linkId]?.later)
        : undefined;
  pinned.current = asking?.linkId;
  // The card whose status line takes focus when the dialog closes on an answer.
  const answered = useRef<string | undefined>(undefined);
  // The check the dialog has on screen: set right after showModal(), so a queued close event names it, not a later render's.
  const shown = useRef<string | undefined>(undefined);
  // How many close events the page's own close() calls still have coming, so they aren't taken for the browser's.
  const pageClosed = useRef(0);
  // The link the answer buttons were armed for. Naming it keeps another recipient's buttons dead in the render that swaps them in.
  const [armedFor, setArmedFor] = useState<string | undefined>(undefined);
  const armed = asking !== undefined && armedFor === asking.linkId;
  useEffect(() => {
    const el = dialog.current;
    if (!el) {
      return;
    }
    if (el.open) {
      pageClosed.current += 1;
      el.close();
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (asking) {
      el.showModal();
      shown.current = asking.linkId;
      const id = asking.linkId;
      timer = setTimeout(() => setArmedFor(id), ARM_MS);
    } else {
      // Nothing more to ask: focus goes to the card of the check just answered, or last shown and put off.
      const target = answered.current ?? shown.current;
      if (target) {
        document.querySelector<HTMLElement>(`[data-status="${target}"]`)?.focus();
      }
      shown.current = undefined;
      setArmedFor(undefined);
    }
    answered.current = undefined;
    return () => clearTimeout(timer);
  }, [asking?.linkId]);
  const answer = (event: MouseEvent, linkId: string, matches: boolean) => {
    // The second click of a double-click would answer the next check.
    if (event.detail > 1 || !armed) {
      return;
    }
    answered.current = linkId;
    onCheck(linkId, matches);
  };
  if (recipients.length === 0) {
    return null;
  }
  const done = recipients.filter((r) => r.status === "delivered");
  const ordered = [...recipients.filter((r) => r.status !== "delivered"), ...done];
  return (
    <>
      <ul class="mt-3 mb-4 grid gap-3" aria-label={t.send.recipients}>
        {ordered.map((recipient) => (
          <RecipientRow
            // Names are unique (onAdd refuses a taken one) and survive a link swap, so the card keeps its live regions and focus.
            key={recipient.name}
            recipient={recipient}
            fileSize={fileSize}
            statusText={statusText}
            onRemove={onRemove}
            onAllow={onAllow}
            check={checks[recipient.linkId]}
            fingerprint={fingerprints[recipient.linkId]}
            onCompare={
              unanswered(recipient) && checks[recipient.linkId]?.later
                ? () => onLater(recipient.linkId, false)
                : undefined
            }
            chat={chat}
            post={post}
            channel={channelLinks.has(recipient.linkId) ? post?.channel : undefined}
            postLead={postLead}
          />
        ))}
      </ul>
      {/* A native dialog: it holds focus and dims the page without injecting a style, which the CSP blocks. */}
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        class="m-auto w-[min(24rem,calc(100vw-2rem))] rounded-2xl border border-border bg-popover p-6 text-popover-foreground shadow-xl backdrop:bg-black/50"
        // Escape puts the check off; the card then offers it again.
        onCancel={(event) => {
          event.preventDefault();
          if (asking) {
            onLater(asking.linkId, true);
          }
        }}
        // A held key would answer the next check.
        onKeyDown={(event) => {
          if (event.repeat) {
            event.preventDefault();
          }
        }}
        // The browser closed it on its own: put the check off, so the card offers it again.
        onClose={() => {
          if (pageClosed.current > 0) {
            pageClosed.current -= 1;
          } else if (shown.current) {
            onLater(shown.current, true);
          }
        }}
      >
        {asking && (
          <div key={asking.linkId}>
            {/* Takes the focus, not a button: the dialog can open while the sender types a name, and
                their Enter must not answer the check. */}
            <h3
              id={titleId}
              tabIndex={-1}
              autofocus
              class="m-0 text-[1.25rem] font-bold wrap-anywhere outline-none"
            >
              {t.send.check.titleFor(asking.name)}
            </h3>
            <div class="mt-4">
              <CheckNumber number={checks[asking.linkId]?.number} />
            </div>
            <p class="mt-3 mb-0 text-[0.9rem]">
              {t.send.check.ask(
                asking.name,
                channelLinks.has(asking.linkId) ? post?.channel : undefined,
              )}
            </p>
            <div class="mt-6 flex flex-row-reverse flex-wrap items-center gap-x-3 gap-y-2">
              <Button
                type="button"
                aria-label={t.send.check.matchesFor(asking.name)}
                disabled={!armed}
                onClick={(event) => answer(event, asking.linkId, true)}
              >
                {t.send.check.matches}
              </Button>
              <Button
                type="button"
                variant="outline"
                aria-label={t.send.check.differsFor(asking.name)}
                disabled={!armed}
                onClick={(event) => answer(event, asking.linkId, false)}
              >
                {t.send.check.differs}
              </Button>
              <Button
                type="button"
                variant="link"
                onClick={(event) => event.detail <= 1 && onLater(asking.linkId, true)}
              >
                {t.send.check.later}
              </Button>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}

type RowProps = {
  recipient: Recipient;
  fileSize: number;
  statusText: StatusText;
  onRemove(linkId: string): void;
  onAllow(linkId: string): void;
  check: CheckView | undefined;
  /** An answered request's key fingerprint. */
  fingerprint: string | undefined;
  /** Opens the safety number's dialog again, while the sender has put it off. */
  onCompare: (() => void) | undefined;
  chat: boolean;
  post: ChatPost | undefined;
  /** The channel this card was made for, or undefined for a card made for a person. */
  channel: string | undefined;
  postLead: string;
};

function RecipientRow({
  recipient,
  fileSize,
  statusText,
  onRemove,
  onAllow,
  check,
  fingerprint,
  onCompare,
  chat,
  post,
  channel,
  postLead,
}: RowProps) {
  const { name, url, status, linkId, path, ask, noRelay, noConnect, error, email, mail, unbound } =
    recipient;
  // Bytes of the bundle the file goes in, its header included (0111): never shown past the file.
  const bytesSent = Math.min(recipient.bytesSent, fileSize);
  const { t, lang } = useI18n();
  const { note, copy } = useCopyNote();

  const open = status === "waiting" || status === "declined" || status === "failed";
  // A link the server may still email, or whose email binding died, is not to be shared, and an
  // answered request's link is the requester's own: there is nothing to pass on.
  const answers = recipient.jobKey !== undefined;
  const shareable = open && !answers && !unmarked(recipient) && !unbound && !recipient.locked;
  const checkFailed = error === CHECK_DIFFERS || error === CHECK_EXPIRED || error === CHECK_LIMIT;
  const asked = ask !== undefined;
  const blocked = asked || noRelay || noConnect;
  const lost = open && unbound;
  const passed = chat ? `${t.send.chatLine}\n${url}` : url;
  // Keyed to the link, so a link swapped in after a refused email starts unposted.
  const [posting, setPosting] = useState<{
    url: string;
    state: "sending" | "posted" | "failed";
    at?: number;
  }>();
  const postState = posting?.url === url ? posting.state : undefined;
  const postable =
    post !== undefined &&
    shareable &&
    (postState === "sending" || (postState === undefined && post.open));
  const postNote = !post
    ? ""
    : postState === "posted"
      ? t.send.chat.posted(
          post.channel,
          new Intl.DateTimeFormat(lang, {
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
          }).format(posting?.at),
        )
      : !shareable
        ? ""
        : postState === "failed"
          ? t.send.post.failed(post.where)
          : postState === undefined && !post.open
            ? t.send.post.over
            : "";
  const chatStatus = !channel
    ? undefined
    : status === "waiting"
      ? postState === "posted"
        ? t.send.chat.waiting(channel)
        : t.send.chat.unposted
      : status === "connecting" || status === "offered"
        ? t.send.chat.opened(channel)
        : status === "checking"
          ? t.send.chat.checking(channel)
          : undefined;
  const noteRef = useRef<HTMLParagraphElement>(null);
  // The post button goes once it has answered, so the note takes its focus.
  const noteTakesFocus = useRef(false);
  useEffect(() => {
    if (noteTakesFocus.current && postNote) {
      noteTakesFocus.current = false;
      noteRef.current?.focus();
    }
  }, [postNote]);
  const onPost = async (event: MouseEvent) => {
    const button = event.currentTarget;
    if (!post || postState !== undefined) {
      return;
    }
    const sent = post.send(passed, postLead);
    if (!sent) {
      noteTakesFocus.current = document.activeElement === button;
      return;
    }
    setPosting({ url, state: "sending" });
    const ok = await sent;
    noteTakesFocus.current = document.activeElement === button;
    setPosting(ok ? { url, state: "posted", at: Date.now() } : { url, state: "failed" });
  };
  const removeButton = (
    <Button
      type="button"
      variant="link"
      aria-label={t.send.removeFor(name, channel)}
      data-remove={linkId}
      // Focus moves to the next Remove button, so a held Enter would remove it too.
      onKeyDown={(event) => {
        if (event.repeat) {
          event.preventDefault();
        }
      }}
      onClick={() => onRemove(linkId)}
    >
      {t.send.remove}
    </Button>
  );

  return (
    <li class="min-w-0">
      <Card>
        {/* The least height fits every state a link passes through on its way to delivered, so the
            cards below never move. Only a
            long error makes a card taller. */}
        <CardContent
          className={`flex flex-col ${MIN_HEIGHT[email ? "email" : "plain"][chat ? "chat" : "link"]}`}
        >
          <p class="m-0 text-[1.05rem] font-semibold wrap-anywhere">{name}</p>
          {/* Always under the name, so the card keeps its shape. Not for a link that must not be
              passed on: one the server may still email, one whose email binding died, a locked one.
              An answered request shows its key fingerprint there instead. */}
          {answers ? (
            <p class="mt-1 mb-0 text-[0.85rem] text-muted-foreground">
              {t.send.submit.fingerprint}{" "}
              <span class="font-mono text-foreground select-all wrap-anywhere">{fingerprint}</span>
              <br />
              {t.send.submit.fingerprintHint}
            </p>
          ) : (
            !unmarked(recipient) &&
            !unbound &&
            !recipient.locked && (
              <>
                {chat && (
                  <p class="mt-1 mb-0 text-[0.75rem] leading-4 text-muted-foreground">
                    {t.send.chatLine}
                  </p>
                )}
                <output
                  class={`mt-0.5 block font-mono text-[0.7rem] text-muted-foreground ${shareable ? "select-all" : ""} ${note === "failed" ? "wrap-anywhere" : "truncate"}`}
                  aria-label={t.send.linkFor(name)}
                >
                  {url}
                </output>
              </>
            )
          )}
          <Steps
            status={status}
            check={recipient.check === true}
            sent={fileSize > 0 ? bytesSent / fileSize : 0}
            stopped={
              status === "declined"
                ? "opened"
                : error === INTERRUPTED || error === CHECKSUM_MISMATCH
                  ? "receiving"
                  : undefined
            }
          />
          <p
            data-status={linkId}
            tabIndex={-1}
            class={`mt-2 mb-0 flex items-center gap-1.5 text-[0.9rem] wrap-anywhere outline-none ${blocked || checkFailed || error === INTERRUPTED ? "text-destructive" : (STATUS_COLOR[status] ?? "")}`}
            aria-live="polite"
          >
            {(status === "failed" || blocked || checkFailed || error === INTERRUPTED) && (
              <Icon name="alert" />
            )}
            {status === "declined" && !blocked && <Icon name="declined" />}
            <span>
              {asked
                ? t.send.ask(name, channel)
                : noRelay
                  ? t.send.noRelay(name, channel)
                  : noConnect
                    ? t.send.noConnect(name, channel)
                    : error === INTERRUPTED
                      ? statusText.interrupted(name, channel)
                      : error === TOO_SMALL_FOR_TEXT
                        ? t.secret.unsendable(name, channel)
                        : error === CHECK_DIFFERS
                          ? t.send.check.differed
                          : error === CHECK_EXPIRED
                            ? t.send.check.expired
                            : error === CHECK_LIMIT
                              ? t.send.check.limit(CHECK_ATTEMPTS, channel)
                              : error === SENDER_OUTDATED
                                ? statusText.senderOutdated(name, channel)
                                : error === RECIPIENT_OUTDATED
                                  ? statusText.recipientOutdated(name, channel)
                                  : error === FILE_LOST
                                    ? t.send.lostLink
                                    : (chatStatus ?? statusText[status](name, channel))}
            </span>
          </p>
          {email && mail && (
            <p
              class={`mt-1 mb-0 text-[0.9rem] wrap-anywhere ${lost || mail === "failed" || mail === "limit" ? "text-destructive" : "text-muted-foreground"}`}
              aria-live="polite"
            >
              {t.send.mail[lost ? "lost" : mail](maskAddress(email))}
            </p>
          )}
          {post && (
            <p
              ref={noteRef}
              tabIndex={-1}
              aria-live="polite"
              class={`mt-1 mb-0 text-[0.9rem] wrap-anywhere outline-none empty:sr-only ${postState === "failed" ? "text-destructive" : "text-muted-foreground"}`}
            >
              {postNote || null}
            </p>
          )}
          {path && <PathNote path={path} />}
          {status === "checking" && (
            <p class="mt-2 mb-0 text-[0.9rem] text-muted-foreground empty:sr-only" role="status">
              {check?.said && t.send.check.waiting}
            </p>
          )}
          {status === "receiving" && (
            <p class="mt-3 mb-0 text-[0.85rem] text-muted-foreground tabular-nums">
              {/* The receiving step above draws this; screen readers get it here. */}
              <progress
                class="sr-only"
                aria-label={t.send.progressFor(name)}
                max={Math.max(fileSize, 1)}
                value={fileSize > 0 ? bytesSent : 0}
              />
              {formatProgress(bytesSent, fileSize, lang)}
            </p>
          )}
          {/* Every button in one row at the card's lower right. Reversed, so the main one
              stays first for the keyboard and sits outermost for the thumb. */}
          <div class="mt-auto flex flex-row-reverse flex-wrap items-center gap-x-3 gap-y-2 pt-3">
            {asked && (
              <Button type="button" onClick={() => onAllow(linkId)}>
                {t.send.allowRelayFor(name)}
              </Button>
            )}
            {onCompare && (
              <Button type="button" aria-label={t.send.check.compareFor(name)} onClick={onCompare}>
                {t.send.check.compare}
              </Button>
            )}
            {postable && (
              <Button
                type="button"
                variant={asked ? "outline" : "default"}
                className="h-auto min-h-8 max-w-full py-1 whitespace-normal wrap-anywhere"
                aria-label={t.send.post.toFor(post.where, name)}
                aria-disabled={postState === "sending"}
                onClick={onPost}
              >
                {t.send.post.to(post.where)}
              </Button>
            )}
            {shareable && (
              <Button
                type="button"
                // One main button per card: while the sender is asked, that is the answer, and while a post is offered or after it, the post.
                variant={asked || postable || postState === "posted" ? "outline" : "default"}
                aria-label={t.send.copyFor(name)}
                onClick={() => copy(passed)}
              >
                <SwapLabel
                  idle={t.send.copy}
                  active={t.send.copyNote.copied}
                  on={note === "copied"}
                />
              </Button>
            )}
            {shareable && canShare && (
              <Button
                type="button"
                variant="outline"
                aria-label={t.send.shareFor(name)}
                // One text, not text and url: some share targets keep only the url.
                onClick={() => navigator.share(chat ? { text: passed } : { url }).catch(() => {})}
              >
                {t.send.share}
              </Button>
            )}
            {/* A delivered link is used up, so there is nothing left to take back. */}
            {status !== "delivered" && removeButton}
            <span
              class={`text-[0.85rem] text-muted-foreground ${note === "copied" ? "sr-only" : ""}`}
              role="status"
            >
              {note && t.send.copyNote[note]}
            </span>
          </div>
        </CardContent>
      </Card>
    </li>
  );
}
