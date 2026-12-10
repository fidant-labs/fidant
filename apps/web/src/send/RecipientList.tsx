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
  TOO_SLOW,
  TOO_SMALL_FOR_TEXT,
  unmarked,
} from "@fidant/transfer/sender-state";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "#components/ui/button";
import { Card, CardContent } from "#components/ui/card";
import { CheckDialog } from "../components/CheckDialog.tsx";
import { LinkSteps as Steps } from "../components/LinkSteps.tsx";
import { useI18n } from "../i18n/I18n.tsx";
import type { Messages } from "../i18n/site-en.ts";
import { formatProgress } from "../lib/format.ts";
import { CheckNumber, Icon, PathNote, SwapLabel, useCopyNote } from "../ui.tsx";

const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

const STATUS_COLOR: Partial<Record<RecipientStatus, string>> = {
  failed: "text-destructive",
  declined: "text-muted-foreground",
};

// ponytail: fixed heights, measured at 390 px and 360 px in both languages, where a chat page's line takes two lines; a status longer than three lines outgrows them
const MIN_HEIGHT = {
  plain: { link: "min-h-55", chat: "min-h-64" },
  email: { link: "min-h-61", chat: "min-h-70" },
};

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
  /** The files' bytes, without any text sent with them; 0 shows no progress (FID-781). */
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
  const unanswered = (r: Recipient) =>
    r.status === "checking" &&
    checks[r.linkId] !== undefined &&
    checks[r.linkId]?.said === undefined;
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
      <CheckDialog
        items={recipients.filter(unanswered).map((r) => ({
          id: r.linkId,
          name: r.name,
          number: checks[r.linkId]?.number ?? "",
          later: checks[r.linkId]?.later,
        }))}
        onAnswer={onCheck}
        onLater={(linkId) => onLater(linkId, true)}
        visible={visible}
        texts={{
          ...t.send.check,
          ask: (linkId, name) =>
            t.send.check.ask(name, channelLinks.has(linkId) ? post?.channel : undefined),
        }}
      />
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
  // Bytes of the bundle the files go in, its header and any text included (0111): never shown past the files.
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
              An answered request shows its key fingerprint there instead, and the connection's
              safety number when the requester compares it (0120 point 4). */}
          {answers ? (
            <>
              <p class="mt-1 mb-0 text-[0.85rem] text-muted-foreground">
                {t.send.submit.fingerprint}{" "}
                <span class="font-mono text-foreground select-all wrap-anywhere">
                  {fingerprint}
                </span>
                <br />
                {t.send.submit.fingerprintHint}
              </p>
              {check && (
                <p class="mt-2 mb-0 text-[0.85rem] text-muted-foreground">{t.send.submit.number}</p>
              )}
              {/* Always there, so the number is heard when it arrives. */}
              <CheckNumber number={check?.number} />
              {check && (
                <p class="mt-0.5 mb-0 text-[0.85rem] text-muted-foreground">
                  {t.send.submit.numberHint}
                </p>
              )}
            </>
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
                : error === INTERRUPTED || error === CHECKSUM_MISMATCH || error === TOO_SLOW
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
                                    : error === TOO_SLOW
                                      ? t.send.submit.tooSlow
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
          {status === "receiving" && fileSize > 0 && (
            <p class="mt-3 mb-0 text-[0.85rem] text-muted-foreground tabular-nums">
              {/* The receiving step above draws this; screen readers get it here. */}
              <progress
                class="sr-only"
                aria-label={t.send.progressFor(name)}
                max={fileSize}
                value={bytesSent}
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
