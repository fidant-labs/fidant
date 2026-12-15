// The submit page's card for what was submitted: how far it has got, the key fingerprint the
// requester can check, the safety number when their form asks for it, and Remove. `SubmitNotice`
// is its status line for a connection that needs the submitter, which step 1 shows on its own
// before Submit, because the requester's form can't arrive until it is solved.

import {
  CHECKSUM_MISMATCH,
  INTERRUPTED,
  RECIPIENT_OUTDATED,
  type Recipient,
  SENDER_OUTDATED,
  TOO_SLOW,
  TOO_SMALL_FOR_TEXT,
} from "@fidant/transfer/sender-state";
import { Icon } from "#components/icons";
import { Button } from "#components/ui/button";
import { Card, CardContent } from "#components/ui/card";
import { CheckNumber } from "../../components/CheckNumber.tsx";
import { LinkSteps } from "../../components/LinkSteps.tsx";
import { PathNote } from "../../components/path.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import type { Messages } from "../../i18n/site-en.ts";
import { formatProgress } from "../../lib/format.ts";

type Submit = Messages["submit"];

/** What went wrong with the connection or the transfer, or the question about our relay. Undefined while all is well. */
export function problemOf(r: Recipient | undefined, t: Submit): string | undefined {
  const { status } = t;
  if (!r) {
    return undefined;
  }
  if (r.ask !== undefined) {
    return status.ask;
  }
  if (r.noRelay) {
    return status.noRelay;
  }
  if (r.noConnect) {
    return status.noConnect;
  }
  switch (r.error) {
    case undefined:
      return undefined;
    case INTERRUPTED:
      return status.interrupted;
    case TOO_SLOW:
      return status.tooSlow;
    case TOO_SMALL_FOR_TEXT:
      return status.unsendable;
    case SENDER_OUTDATED:
      return t.outdated;
    case RECIPIENT_OUTDATED:
      return status.requesterOutdated;
    default:
      return status.failed;
  }
}

function statusOf(r: Recipient | undefined, { status }: Submit): string {
  if (!r) {
    return status.waiting;
  }
  switch (r.status) {
    // A request never runs the send page's check, which "checking" belongs to.
    case "connecting":
    case "checking":
      return status.connecting;
    default:
      return status[r.status];
  }
}

/** The relay question's answer. */
function AllowRelay({ onAllow }: { onAllow(): void }) {
  const { t } = useI18n();
  return (
    <Button type="button" onClick={onAllow}>
      {t.submit.allowRelay}
    </Button>
  );
}

/** A connection problem before Submit. Always rendered, so the sentence is announced when it appears. */
export function SubmitNotice({
  recipient,
  onAllow,
}: {
  recipient: Recipient | undefined;
  onAllow(): void;
}) {
  const { t } = useI18n();
  const problem = problemOf(recipient, t.submit);
  return (
    <div class={problem ? "my-8" : undefined}>
      <p class="m-0 flex items-center gap-1.5 text-destructive empty:sr-only" aria-live="polite">
        {problem && <Icon name="alert" />}
        {problem && <span>{problem}</span>}
      </p>
      {recipient?.ask !== undefined && (
        <div class="mt-3">
          <AllowRelay onAllow={onAllow} />
        </div>
      )}
    </div>
  );
}

/**
 * The connection's safety number, when the requester's form asks for it (decision 0120 point 4).
 * Their page asks about it as soon as the two are connected, so step 1 shows it before Submit.
 */
function SafetyNumber({ number }: { number: string | undefined }) {
  const { t } = useI18n();
  return (
    <div class={number ? "mt-2 text-[0.85rem] text-muted-foreground" : undefined}>
      {number && <p class="m-0">{t.submit.number}</p>}
      {/* Always there, so the number is heard when it arrives. */}
      <div class="text-foreground">
        <CheckNumber number={number} />
      </div>
      {number && <p class="mt-0.5 mb-0">{t.submit.numberHint}</p>}
    </div>
  );
}

/**
 * What the requester can check against their page: the key fingerprint, which they may paste
 * before the reply (0121), and the safety number. Step 1 shows it from when the form arrives
 * until Submit, and the card after.
 */
export function KeyCheck({
  fingerprint,
  number,
}: {
  fingerprint: string | undefined;
  number: string | undefined;
}) {
  const { t } = useI18n();
  return (
    <>
      <p class="mt-4 mb-0 text-[0.85rem] text-muted-foreground">
        {t.submit.fingerprint}{" "}
        <span class="font-mono text-foreground select-all wrap-anywhere">{fingerprint}</span>
        <br />
        {t.submit.fingerprintHint}
      </p>
      <SafetyNumber number={number} />
    </>
  );
}

export function SubmissionCard({
  recipient,
  size,
  fingerprint,
  number,
  onAllow,
  onRemove,
}: {
  /** The request's link in the sender's state. None for the moment before a group's link is hosted again. */
  recipient: Recipient | undefined;
  /** The submitted files' bytes, without any text sent with them; 0 shows no progress (FID-781). */
  size: number;
  fingerprint: string | undefined;
  /** The connection's safety number, when the requester's form asks for it (decision 0120 point 4). */
  number: string | undefined;
  onAllow(): void;
  onRemove(): void;
}) {
  const { t, lang } = useI18n();
  const problem = problemOf(recipient, t.submit);
  const status = recipient?.status ?? "waiting";
  const error = recipient?.error;
  // Bytes of the bundle it goes in, its header and any text included (0111): never shown past the files.
  const sent = Math.min(recipient?.bytesSent ?? 0, size);
  return (
    <Card className="relative">
      {/* The least height fits every state on the way to delivered, so the card doesn't grow. */}
      <CardContent className="flex min-h-55 flex-col">
        {/* Room for Remove at the upper right. */}
        <div class="pr-8">
          <LinkSteps
            status={status}
            check={false}
            names={t.submit.steps}
            sent={size > 0 ? sent / size : 0}
            stopped={
              status === "declined"
                ? "opened"
                : error === INTERRUPTED || error === CHECKSUM_MISMATCH || error === TOO_SLOW
                  ? "receiving"
                  : undefined
            }
          />
        </div>
        <p
          id="submit-status"
          tabIndex={-1}
          class={`mt-2 mb-0 flex items-center gap-1.5 text-[0.9rem] wrap-anywhere outline-none ${problem ? "text-destructive" : status === "declined" ? "text-muted-foreground" : ""}`}
          aria-live="polite"
        >
          {problem ? <Icon name="alert" /> : status === "declined" && <Icon name="declined" />}
          <span>{problem ?? statusOf(recipient, t.submit)}</span>
        </p>
        {recipient?.path && <PathNote path={recipient.path} />}
        {status === "receiving" && size > 0 && (
          <p class="mt-3 mb-0 text-[0.85rem] text-muted-foreground tabular-nums">
            {/* The receiving step above draws this; screen readers get it here. */}
            <progress class="sr-only" aria-label={t.submit.progress} max={size} value={sent} />
            {formatProgress(sent, size, lang)}
          </p>
        )}
        <KeyCheck fingerprint={fingerprint} number={number} />
        {recipient?.ask !== undefined && (
          <div class="mt-auto flex justify-end pt-3">
            <AllowRelay onAllow={onAllow} />
          </div>
        )}
        {/* At the upper right, as on the send and request cards, but last in the markup, so the
            keyboard reaches it after the rest. A delivered submission has nothing left to take back. */}
        {status !== "delivered" && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute top-2 right-2"
            aria-label={t.submit.remove}
            onClick={onRemove}
          >
            <Icon name="x" />
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
