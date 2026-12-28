// The submit page's card for what was submitted: how far it has got, the key fingerprint the
// requester can check, the safety number when their form asks for it, and Remove. `SubmitNotice`
// is its status line for a connection that needs the submitter, which step 1 shows on its own
// before Submit, because the requester's form can't arrive until it is solved.

import { LINK_CLOSED, type Recipient, wentStraight } from "@fidant/transfer/sender-state";
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "#components/icons";
import { AllowButton } from "../../components/AllowButton.tsx";
import { CheckNumber } from "../../components/CheckNumber.tsx";
import { ItemCard } from "../../components/ItemCard.tsx";
import { LinkSteps, SentLine } from "../../components/LinkSteps.tsx";
import { PathNote } from "../../components/path.tsx";
import { RemoveButton } from "../../components/RemoveButton.tsx";
import { Hint } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import { share } from "../../lib/format.ts";
import { stoppedAt } from "../../lib/stopped.ts";
import { arrivalOf, problemOf, statusOf } from "./submit-status.ts";

/** How long a wait lasts before the page says what it can't tell: most connect well before it. */
const WAITING_HINT_MS = 5000;

/** Under a waiting line, once the wait has lasted a while (decision 0227). */
export function WaitingHint() {
  const { t } = useI18n();
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), WAITING_HINT_MS);
    return () => clearTimeout(timer);
  }, []);
  // Always there, so a screen reader announces the text when it appears.
  return (
    <Hint class="mt-1 mb-0 empty:sr-only" role="status">
      {long && t.submit.waitingHint}
    </Hint>
  );
}

/** A connection problem before Submit. Always rendered, so the sentence is announced when it appears. */
export function SubmitNotice({
  recipient,
  usedUp,
  earlier,
  onAllow,
  passFocus,
}: {
  recipient: Recipient | undefined;
  usedUp: boolean;
  /** The page stopped a submission that may have arrived. */
  earlier: boolean;
  onAllow(): void;
  passFocus(): void;
}) {
  const { t } = useI18n();
  const problem = problemOf(
    recipient && earlier ? { ...recipient, unconfirmed: true } : recipient,
    t.submit,
    usedUp,
  );
  const asked = recipient?.ask !== undefined;
  return (
    <div class={problem ? "my-8" : undefined}>
      <p
        class={`m-0 flex items-center gap-1.5 empty:sr-only ${asked ? "font-medium" : "text-destructive"}`}
        aria-live="polite"
      >
        {problem && <Icon name={asked ? "bell" : "alert"} />}
        {problem && <span>{problem}</span>}
      </p>
      <p class="mt-2 mb-0 text-[0.9rem] empty:sr-only" role="status">
        {earlier && t.submit.status.earlier}
      </p>
      {asked && (
        <div class="mt-3">
          <AllowButton onAllow={onAllow} passFocus={passFocus}>
            {t.submit.allowRelay}
          </AllowButton>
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
  usedUp,
  size,
  fingerprint,
  number,
  onAllow,
  onRemove,
}: {
  /** The request's link in the sender's state. None for the moment before a group's link is hosted again. */
  recipient: Recipient | undefined;
  /** The link is used up and locked (0157): no retry is coming. */
  usedUp: boolean;
  /** The submitted files' bytes, without any text sent with them; 0 shows no progress (FID-781). */
  size: number;
  fingerprint: string | undefined;
  /** The connection's safety number, when the requester's form asks for it (decision 0120 point 4). */
  number: string | undefined;
  onAllow(): void;
  onRemove(): void;
}) {
  const { t } = useI18n();
  const closed = recipient?.error === LINK_CLOSED;
  const { closed: said, closedUnconfirmed, closedNext } = t.submit.status;
  const problem = closed
    ? `${said} ${closedUnconfirmed} ${closedNext}`
    : problemOf(recipient, t.submit, usedUp, size > 0);
  const asked = recipient?.ask !== undefined;
  const status = recipient?.status ?? "waiting";
  const straight = recipient !== undefined && wentStraight(recipient);
  const statusRef = useRef<HTMLParagraphElement>(null);
  // Bytes of the bundle it goes in, its header and any text included (0111): never shown past the files.
  const sent = Math.min(recipient?.bytesSent ?? 0, size);
  return (
    // The least height fits every state on the way to delivered, so the card doesn't grow. A
    // delivered submission has nothing left to take back.
    <ItemCard
      class="min-h-63"
      title={
        // The steps are the card's first line, at the size they have on the other cards.
        <div class="min-w-0 flex-1 text-sm font-normal">
          <LinkSteps
            status={status}
            check={false}
            names={t.submit.steps}
            sent={share(sent, size)}
            stopped={stoppedAt(status, recipient?.error)}
          />
        </div>
      }
      actions={
        status !== "delivered" && <RemoveButton aria-label={t.submit.remove} onClick={onRemove} />
      }
    >
      <p
        ref={statusRef}
        tabIndex={-1}
        class={`mt-2 mb-0 flex items-center gap-1.5 text-[0.9rem] wrap-anywhere outline-none ${asked ? "font-medium" : problem ? "text-destructive" : status === "declined" ? "text-muted-foreground" : ""}`}
        aria-live="polite"
      >
        {problem ? (
          <Icon name={asked ? "bell" : "alert"} />
        ) : (
          status === "declined" && <Icon name="declined" />
        )}
        <span class="whitespace-pre-line">
          {straight ? t.send.straight.status : (problem ?? statusOf(recipient, t.submit, usedUp))}
        </span>
      </p>
      {/* Always there, and apart from the status, so it is announced once and not at each try. */}
      <p class="mt-1 mb-0 text-[0.9rem] empty:sr-only" role="status">
        {arrivalOf(recipient, t.submit)}
      </p>
      {status === "waiting" && !problem && <WaitingHint />}
      {recipient?.path && <PathNote path={recipient.path} straight={straight} />}
      {status === "receiving" && size > 0 && (
        <SentLine label={t.submit.progress} sent={sent} size={size} />
      )}
      {!usedUp && !closed && <KeyCheck fingerprint={fingerprint} number={number} />}
      {asked && (
        <div class="mt-auto flex justify-end pt-3">
          <AllowButton
            onAllow={onAllow}
            passFocus={() => statusRef.current?.focus({ preventScroll: true })}
          >
            {t.submit.allowRelay}
          </AllowButton>
        </div>
      )}
    </ItemCard>
  );
}
