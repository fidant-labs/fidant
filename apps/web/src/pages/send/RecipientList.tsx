// One card per recipient (status, email, connection path, progress, link, copy and remove), and one
// dialog for the safety number (components/CheckDialog.tsx), which names its recipient so the number
// is never read off the wrong card.
//
// A link that couldn't connect directly while a relay is up asks the sender to allow our relay
// (decision 0036): the status line says so, and the button sits outside it, so a screen reader
// hears the sentence once. Focus stays where the sender has it.
//
// Only the status sentence, the email line, the safety number and the check's
// confirmation sit in live regions, so screen readers hear "Sending through
// Anna's link", "Email sent to a***@example.se" and so on, not every progress tick. Each status names the link or the masked
// address, not the person, because whoever opens a link may not be the person
// it was made for. A delivery that went straight says so in its place: the card's title names
// the link, and screen readers still hear it (decision 0203).

import { maskAddress } from "@fidant/protocol";
import {
  arrivalNote,
  CHECK_ATTEMPTS,
  CHECK_DIFFERS,
  CHECK_EXPIRED,
  CHECK_LIMIT,
  checkNote,
  emailBound,
  FILE_LOST,
  INTERRUPTED,
  RECIPIENT_OUTDATED,
  type Recipient,
  SENDER_OUTDATED,
  TOO_SMALL_FOR_TEXT,
  unmarked,
  wentStraight,
} from "@fidant/transfer/sender-state";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "#components/icons";
import { Button, dropRepeat } from "#components/ui/button";
import { ActivityButton, ActivityDialog } from "../../components/ActivityLog.tsx";
import { AllowButton } from "../../components/AllowButton.tsx";
import { CheckDialog } from "../../components/CheckDialog.tsx";
import { SwapLabel, useCopyNote } from "../../components/copy.tsx";
import { ItemCard } from "../../components/ItemCard.tsx";
import { SentLine, LinkSteps as Steps } from "../../components/LinkSteps.tsx";
import { PathNote } from "../../components/path.tsx";
import { RemoveButton } from "../../components/RemoveButton.tsx";
import { Hint } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import { formatPercent, share } from "../../lib/format.ts";
import { onPhone } from "../../lib/keep-open.ts";
import type { ActivityLogs } from "../../lib/send-activity.ts";
import { stoppedAt } from "../../lib/stopped.ts";

const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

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
  logs: ActivityLogs;
  /** The files' bytes, without any text sent with them; 0 shows no progress (FID-781). */
  fileSize: number;
  onRemove(linkId: string): void;
  /** The sender allows our relay for the asking link. */
  onAllow(linkId: string): void;
  /** Open checks by link ID. */
  checks: Readonly<Record<string, CheckView>>;
  /** The sender said the numbers match, or differ, about `number`, the one the dialog showed. */
  onCheck(linkId: string, matches: boolean, number: string): void;
  /** The sender put the check's dialog off, or asked for it again. */
  onLater(linkId: string, later: boolean): void;
  /** False while the page is hidden: the dialog stays closed then. */
  visible: boolean;
  /** The page was opened from a chat: each link is copied and shared after a line that says it is live only. */
  chat: boolean;
  post?: ChatPost | undefined;
  /** The links made for the chat's channel. */
  channelLinks: ReadonlySet<string>;
  /** A card's Post button is about to post. */
  onPosting(): void;
};

export function RecipientList({
  recipients,
  logs,
  fileSize,
  onRemove,
  onAllow,
  checks,
  onCheck,
  onLater,
  visible,
  chat,
  post,
  channelLinks,
  onPosting,
}: Props) {
  const { t } = useI18n();
  // The name whose activity log is open.
  const [logOf, setLogOf] = useState<string>();
  // The links the chat took a post of. One that got no answer isn't here, though it may be in the chat.
  const [posted, setPosted] = useState<ReadonlySet<string>>(new Set());
  const unanswered = (r: Recipient) =>
    r.status === "checking" &&
    checks[r.linkId] !== undefined &&
    checks[r.linkId]?.said === undefined;
  if (recipients.length === 0) {
    return null;
  }
  // Not the links for a chat: the channel's, or every link when we can't tell which are.
  const personal = !chat || post ? recipients.filter((r) => !channelLinks.has(r.linkId)) : [];
  const toSend = (r: Recipient) => openLink(r) && passableLink(r) && !emailBound(r);
  const done = recipients.filter((r) => r.status === "delivered");
  const ordered = [...recipients.filter((r) => r.status !== "delivered"), ...done];
  return (
    <>
      {personal.length > 0 && (
        <Hint class={`mt-3 mb-0 ${personal.some(toSend) ? "" : "invisible"}`}>
          {t.send.shareTip}
        </Hint>
      )}
      {done.length < recipients.length && onPhone() && (
        <p class="mt-3 mb-0 text-[0.85rem] text-muted-foreground">{t.send.comeBack}</p>
      )}
      <ul class="mt-3 mb-4 grid gap-3" aria-label={t.send.recipients}>
        {ordered.map((recipient) => {
          const log = logs.get(recipient.name);
          return (
            <RecipientRow
              // Names are unique (onAdd refuses a taken one) and survive a link swap, so the card keeps its live regions and focus.
              key={recipient.name}
              recipient={recipient}
              logButton={
                log && (
                  <ActivityButton
                    name={recipient.name}
                    log={log}
                    onOpen={() => setLogOf(recipient.name)}
                  />
                )
              }
              fileSize={fileSize}
              onRemove={onRemove}
              onAllow={onAllow}
              check={checks[recipient.linkId]}
              onCompare={
                unanswered(recipient) && checks[recipient.linkId]?.later
                  ? () => onLater(recipient.linkId, false)
                  : undefined
              }
              chat={chat}
              post={post}
              channel={channelLinks.has(recipient.linkId) ? post?.channel : undefined}
              onPosting={onPosting}
              onPosted={() => setPosted((before) => new Set(before).add(recipient.linkId))}
            />
          );
        })}
      </ul>
      {/* Outside the cards: a delivered card moves in the list, which would close its own. */}
      <ActivityDialog
        name={logOf}
        log={visible && logOf !== undefined ? logs.get(logOf) : undefined}
        onClose={() => setLogOf(undefined)}
      />
      <CheckDialog
        items={recipients.filter(unanswered).map((r) => ({
          id: r.linkId,
          name: r.name,
          number: checks[r.linkId]?.number ?? "",
          later: checks[r.linkId]?.later,
          mismatched: r.lastCheck === "differed",
        }))}
        onAnswer={onCheck}
        onLater={(linkId) => onLater(linkId, true)}
        visible={visible}
        texts={{
          ...t.send.check,
          ask: (linkId, name) =>
            t.send.check.ask(
              name,
              channelLinks.has(linkId) ? post?.channel : undefined,
              posted.has(linkId),
            ),
        }}
      />
    </>
  );
}

/** The line's `data-waiting`, the text it has while the link waits, holds its space, invisible. */
const HOLDS_WAITING =
  "grid after:invisible after:[grid-area:1/1] after:content-[attr(data-waiting)]";

const openLink = ({ status }: Recipient) =>
  status === "waiting" || status === "declined" || status === "failed";
/** A link the server may still email, or whose email binding died, is not to be shared. */
const passableLink = (recipient: Recipient) =>
  !unmarked(recipient) && !recipient.unbound && !recipient.locked;

type RowProps = {
  recipient: Recipient;
  logButton: ComponentChildren;
  fileSize: number;
  onRemove(linkId: string): void;
  onAllow(linkId: string): void;
  check: CheckView | undefined;
  /** Opens the safety number's dialog again, while the sender has put it off. */
  onCompare: (() => void) | undefined;
  chat: boolean;
  post: ChatPost | undefined;
  /** The channel this card was made for, or undefined for a card made for a person. */
  channel: string | undefined;
  onPosting(): void;
  /** The chat took this card's post. */
  onPosted(): void;
};

function RecipientRow({
  recipient,
  logButton,
  fileSize,
  onRemove,
  onAllow,
  check,
  onCompare,
  chat,
  post,
  channel,
  onPosting,
  onPosted,
}: RowProps) {
  const { name, url, status, linkId, path, ask, noRelay, noConnect, error, email, mail, unbound } =
    recipient;
  // Bytes of the bundle the files go in, its header and any text included (0111): never shown past the files.
  const bytesSent = Math.min(recipient.bytesSent, fileSize);
  const { t, lang } = useI18n();
  const warningId = useId();
  const { note, copy } = useCopyNote();

  const open = openLink(recipient);
  const asked = ask !== undefined;
  const passable = passableLink(recipient);
  const checked = checkNote(recipient);
  const arrival = arrivalNote(recipient);
  const lost = open && unbound;
  // While its email goes out, or its transfer outlives the link, the link's row and buttons hold their space, hidden.
  const placed = passable || !(recipient.locked || asked || lost);
  const shareable = open && passable;
  const checkFailed = error === CHECK_EXPIRED || error === CHECK_LIMIT;
  // It may have arrived, so nothing may be wrong: not in red.
  const maybe = arrival !== undefined && error === INTERRUPTED;
  const failed =
    !asked &&
    (status === "failed" ||
      noRelay ||
      noConnect ||
      checkFailed ||
      (error === INTERRUPTED && !maybe));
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
  const noteState = postState ?? (post && !post.open ? "over" : undefined);
  // Kept from when the link was opened: the note still holds its space then, hidden.
  const heldNote = useRef(noteState);
  if (open) {
    heldNote.current = noteState;
  }
  const postNote = !post
    ? ""
    : heldNote.current === "posted"
      ? t.send.chat.posted(
          post.channel,
          new Intl.DateTimeFormat(lang, {
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
          }).format(posting?.at),
        )
      : heldNote.current === "failed"
        ? t.send.post.failed(post.where)
        : heldNote.current === "over"
          ? t.send.post.over
          : "";
  // Either line says that the link was open once.
  const again = checked !== undefined || arrival !== undefined;
  const waitingLine = channel
    ? t.send.chat.waiting(channel, again)
    : t.send.status.waiting(name, again);
  const chatStatus = !channel
    ? undefined
    : status === "waiting"
      ? postState === "posted"
        ? waitingLine
        : t.send.chat.unposted
      : status === "connecting" || status === "checking" || status === "offered"
        ? postState === "posted"
          ? t.send.chat.opened(channel)
          : t.send.status.offered(name, channel)
        : undefined;
  const straight = wentStraight(recipient);
  // During the check, its dialog or the Compare number button says the rest.
  const statusLine = straight ? (
    <>
      {t.send.straight.status}
      <span class="sr-only">{t.send.straight.through(name, channel)}</span>
    </>
  ) : status === "checking" && check?.said ? (
    t.send.check.waiting
  ) : (
    (chatStatus ??
    (status === "waiting"
      ? waitingLine
      : t.send.status[status === "checking" ? "offered" : status](name, channel)))
  );
  const noteRef = useRef<HTMLParagraphElement>(null);
  // The post button goes once it has answered, so the note takes its focus.
  const noteTakesFocus = useRef(false);
  useEffect(() => {
    if (noteTakesFocus.current && postNote) {
      noteTakesFocus.current = false;
      noteRef.current?.focus();
    }
  }, [postNote]);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const shareRef = useRef<HTMLDivElement>(null);
  // Before the paint: the browser drops focus from what is hidden then.
  useLayoutEffect(() => {
    if (!open && shareRef.current?.contains(document.activeElement)) {
      statusRef.current?.focus({ preventScroll: true });
    }
  }, [open]);
  const onPost = async (event: MouseEvent) => {
    const button = event.currentTarget;
    if (!post || postState !== undefined) {
      return;
    }
    onPosting();
    const sent = post.send(passed, t.send.chat.lead);
    if (!sent) {
      noteTakesFocus.current = document.activeElement === button;
      return;
    }
    setPosting({ url, state: "sending" });
    const ok = await sent;
    noteTakesFocus.current = document.activeElement === button;
    if (ok) {
      onPosted();
    }
    setPosting(ok ? { url, state: "posted", at: Date.now() } : { url, state: "failed" });
  };
  return (
    <li class="min-w-0">
      {/* The card keeps the height it has while the link waits: its status line and its bottom row
          hold the waiting ones' space, and an emailed link's own lines hold theirs, so the cards below
          don't move. Only a long error, the relay's ask and, while the link waits, the note over the
          post button make a card taller (decisions 0168 and 0201). A delivered link is used up, so there is nothing left to take back. */}
      <ItemCard
        title={name}
        aside={logButton}
        asideOver={placed && !chat && note !== "failed"}
        actions={
          status === "delivered" ? (
            // Remove's width, so a long name keeps its lines.
            <span class="w-8" />
          ) : (
            <RemoveButton
              aria-label={t.send.removeFor(name, channel)}
              data-remove={linkId}
              // Focus moves to the next Remove button, so a held Enter would remove it too.
              onKeyDown={dropRepeat}
              onClick={() => onRemove(linkId)}
            />
          )
        }
      >
        {/* Under the name, so the card keeps its shape. A held link's row is empty; a locked or lost link has none. */}
        {placed && (
          <>
            {chat && (
              <p
                class={`mt-1 mb-0 text-[0.75rem] leading-4 text-muted-foreground ${passable ? "" : "invisible"}`}
              >
                {t.send.chatLine}
              </p>
            )}
            {passable ? (
              <output
                class={`mt-0.5 block font-mono text-[0.7rem] text-muted-foreground ${shareable ? "select-all" : ""} ${note === "failed" ? "wrap-anywhere" : "truncate"}`}
                aria-label={t.send.linkFor(name)}
              >
                {url}
              </output>
            ) : (
              <p class="invisible mt-0.5 mb-0 font-mono text-[0.7rem]">&nbsp;</p>
            )}
          </>
        )}
        <Steps
          status={status}
          check={recipient.check === true}
          sent={share(bytesSent, fileSize)}
          stopped={maybe ? undefined : stoppedAt(status, error)}
          names={{
            receiving: (
              <>
                {t.send.steps.receiving}
                {/* On a phone the figure under the steps wouldn't fit beside the connection line. */}
                {status === "receiving" && fileSize > 0 && (
                  <span class="ms-1 sm:hidden">{formatPercent(bytesSent, fileSize, lang)}</span>
                )}
              </>
            ),
          }}
        />
        {/* Always there, and apart from the status, so no join takes it away. */}
        <p
          id={warningId}
          class={`mt-2 mb-0 flex items-center gap-1.5 text-[0.9rem] empty:sr-only ${checked === "differed" ? "text-destructive" : ""}`}
          role="status"
        >
          {checked === "differed" ? (
            <>
              <Icon name="alert" />
              <span>{t.send.check.mismatched}</span>
            </>
          ) : (
            checked && t.send.check.cut
          )}
        </p>
        <p class="mt-2 mb-0 text-[0.9rem] wrap-anywhere empty:sr-only" role="status">
          {arrival &&
            t.send.status[arrival === "now" ? "unconfirmed" : "earlier"](
              name,
              channel,
              postState === "posted",
            )}
        </p>
        <p
          ref={statusRef}
          data-status={linkId}
          // Set while the dialog keeps the card inert, the warning may go unheard: the line that takes focus says it too.
          aria-describedby={checked && warningId}
          tabIndex={-1}
          data-waiting={waitingLine}
          class={`mt-2 mb-0 text-[0.9rem] wrap-anywhere outline-none ${HOLDS_WAITING} ${asked ? "font-medium" : failed ? "text-destructive" : status === "declined" ? "text-muted-foreground" : ""}`}
          aria-live="polite"
          aria-atomic="true"
        >
          <span class="flex items-center gap-1.5 self-start [grid-area:1/1]">
            {asked ? (
              <Icon name="bell" />
            ) : failed ? (
              <Icon name="alert" />
            ) : (
              status === "declined" && <Icon name="declined" />
            )}
            <span>
              {asked
                ? t.send.ask(name, channel)
                : noRelay
                  ? t.send.noRelay(name, channel)
                  : noConnect
                    ? recipient.badLink
                      ? t.send.badLink(name, channel)
                      : t.send.noConnect(name, channel)
                    : error === INTERRUPTED
                      ? maybe
                        ? t.send.status.interruptedMaybe(arrival === "now", name, channel)
                        : t.send.status.interrupted(name, channel)
                      : error === TOO_SMALL_FOR_TEXT
                        ? t.secret.unsendable(name, channel)
                        : error === CHECK_DIFFERS
                          ? t.send.check.differed(arrival !== undefined)
                          : error === CHECK_EXPIRED
                            ? t.send.check.expired
                            : error === CHECK_LIMIT
                              ? t.send.check.limit(
                                  CHECK_ATTEMPTS,
                                  channel,
                                  recipient.lastCheck === "differed",
                                )
                              : error === SENDER_OUTDATED
                                ? t.send.status.senderOutdated(name, channel)
                                : error === RECIPIENT_OUTDATED
                                  ? t.send.status.recipientOutdated(
                                      name,
                                      channel,
                                      postState === "posted",
                                    )
                                  : error === FILE_LOST
                                    ? t.send.lostLink
                                    : statusLine}
            </span>
          </span>
        </p>
        {email && mail && (
          <p
            data-waiting={t.send.mail.sent(maskAddress(email))}
            // Held too: wider than the waiting text in English.
            data-verified={t.send.mail.verified(maskAddress(email))}
            class={`mt-1 mb-0 text-[0.9rem] wrap-anywhere ${HOLDS_WAITING} before:invisible before:[grid-area:1/1] before:content-[attr(data-verified)] ${lost || mail === "failed" || mail === "limit" ? "text-destructive" : "text-muted-foreground"}`}
            aria-live="polite"
          >
            <span class="[grid-area:1/1]">
              {t.send.mail[lost ? "lost" : mail](maskAddress(email))}
            </span>
          </p>
        )}
        {/* The share buttons while the link can be opened, its connection while it moves. The hidden
            buttons keep their space. */}
        <div class="grid min-h-11 items-end pt-3">
          {!open && (
            <div
              class={`flex flex-wrap items-baseline gap-x-3 gap-y-1 [grid-area:1/1] [&_p]:m-0 ${onCompare ? "max-sm:items-center max-sm:[&_p]:grid max-sm:[&_p]:text-xs" : ""}`}
            >
              {path && <PathNote path={path} straight={straight} />}
              {status === "receiving" && fileSize > 0 && (
                <div class="max-sm:sr-only">
                  <SentLine label={t.send.progressFor(name)} sent={bytesSent} size={fileSize} />
                </div>
              )}
              {onCompare && (
                <Button
                  className="ms-auto"
                  aria-label={t.send.check.compareFor(name)}
                  onClick={onCompare}
                >
                  {t.send.check.compare}
                </Button>
              )}
            </div>
          )}
          {/* Reversed, so the main button stays first for the keyboard and sits outermost for the thumb. */}
          {(placed || asked) && (
            <div
              ref={shareRef}
              class={`flex flex-row-reverse flex-wrap items-center gap-x-3 gap-y-2 [grid-area:1/1] ${shareable || asked ? "" : "invisible"}`}
            >
              {asked && (
                <AllowButton
                  onAllow={() => onAllow(linkId)}
                  passFocus={() => statusRef.current?.focus({ preventScroll: true })}
                >
                  {t.send.allowRelayFor(name)}
                </AllowButton>
              )}
              {placed && post && (
                <div class="grid max-w-full items-center">
                  <Button
                    variant={asked ? "outline" : "default"}
                    wrap
                    className={`[grid-area:1/1] ${postable ? "" : "invisible"}`}
                    aria-label={t.send.post.toFor(post.where, name)}
                    aria-disabled={postState === "sending"}
                    disabled={!shareable}
                    onClick={onPost}
                  >
                    {t.send.post.to(post.where)}
                  </Button>
                  <p
                    ref={noteRef}
                    tabIndex={-1}
                    aria-live="polite"
                    class={`m-0 text-end text-[0.9rem] wrap-anywhere outline-none [grid-area:1/1] empty:sr-only ${postState === "failed" ? "text-destructive" : "text-muted-foreground"}`}
                  >
                    {postNote || null}
                  </p>
                </div>
              )}
              {placed && (
                <Button
                  // One main button per card: while the sender is asked, that is the answer, and while a post is offered or after it, the post.
                  variant={asked || postable || postState === "posted" ? "outline" : "default"}
                  aria-label={t.send.copyFor(name)}
                  disabled={!shareable}
                  onClick={() => copy(passed)}
                >
                  <SwapLabel
                    idle={t.send.copy}
                    active={t.send.copyNote.copied}
                    on={note === "copied"}
                  />
                </Button>
              )}
              {placed && canShare && (
                <Button
                  variant="outline"
                  aria-label={t.send.shareFor(name)}
                  disabled={!shareable}
                  // One text, not text and url: some share targets keep only the url.
                  onClick={() => navigator.share(chat ? { text: passed } : { url }).catch(() => {})}
                >
                  {t.send.share}
                </Button>
              )}
              <span
                class={`text-[0.85rem] text-muted-foreground ${note === "copied" ? "sr-only" : ""}`}
                role="status"
              >
                {note && t.send.copyNote[note]}
              </span>
            </div>
          )}
        </div>
      </ItemCard>
    </li>
  );
}
