// The submit page's card for what was submitted: how far it has got, the key fingerprint the
// requester can check, the safety number when their form asks for it or the submitter compares it,
// and Remove. `SubmitNotice` is its status line for a connection that needs the submitter, which
// step 1 shows on its own before Submit, because the requester's form can't arrive until it is
// solved.

import {
  CHECK_ATTEMPTS,
  LINK_CLOSED,
  type Recipient,
  wentStraight,
} from "@fidant/transfer/sender-state";
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "#components/icons";
import { Button } from "#components/ui/button";
import { AllowButton } from "../../components/AllowButton.tsx";
import { SafetyNumber } from "../../components/CheckNumber.tsx";
import { ItemCard } from "../../components/ItemCard.tsx";
import { LinkSteps, SentLine } from "../../components/LinkSteps.tsx";
import { PathNote } from "../../components/path.tsx";
import { RemoveButton } from "../../components/RemoveButton.tsx";
import { Hint } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import { share } from "../../lib/format.ts";
import { stoppedAt } from "../../lib/stopped.ts";
import type { Hold } from "./number-check.ts";
import { problemOf, statusOf } from "./submit-status.ts";

/** The submission's check in the page's dialog, and its status line, which takes focus after an answer. */
export const CHECK_ID = "submission";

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
  differed,
  onAllow,
  passFocus,
}: {
  recipient: Recipient | undefined;
  usedUp: boolean;
  /** The submitter said that the numbers differ, on a link that is used up: a reload is no way on. */
  differed: boolean;
  onAllow(): void;
  passFocus(): void;
}) {
  const { t } = useI18n();
  const problem = differed ? t.submit.check.differed : problemOf(recipient, t.submit, usedUp);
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
 * What the requester can check against their page: the key fingerprint, which they may paste
 * before the reply (0121), and the safety number. Step 1 shows it from when the form arrives
 * until Submit, and the card after.
 */
export function KeyCheck({
  fingerprint,
  number,
  matched,
  check,
  taken = false,
}: {
  fingerprint: string | undefined;
  /** null: this page shows no more numbers for the link (decision 0228). */
  number: string | null | undefined;
  /** The number that the submitter said matches. A later connection has another. */
  matched: string | undefined;
  /** The submitter compares it before anything is sent. */
  check: boolean;
  /** The requester's page took the answer, and shows no number then. */
  taken?: boolean;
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
      <SafetyNumber
        number={number}
        hint={
          matched !== undefined && matched === number
            ? t.request.number.matched
            : matched !== undefined
              ? t.submit.check.matchedEarlier
              : taken
                ? undefined
                : check
                  ? t.submit.check.numberHint
                  : t.submit.numberHint
        }
        withheld={t.submit.numberWithheld(CHECK_ATTEMPTS)}
      />
    </>
  );
}

export function SubmissionCard({
  recipient,
  usedUp,
  size,
  fingerprint,
  number,
  matched,
  check,
  hold,
  onCompare,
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
  /** The connection's safety number, when the requester's form asks for it or the submitter compares it. */
  number: string | null | undefined;
  matched: string | undefined;
  /** Submitted with Safety number (decision 0127). */
  check: boolean;
  /** What waits for the safety number. */
  hold: Hold | undefined;
  onCompare(): void;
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
  const differs = hold?.differs === true && !asked;
  const held = hold && status === "offered";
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
            status={held ? "checking" : status}
            check={check}
            names={{ ...t.submit.steps, ...(check && { opened: t.submit.check.confirmed }) }}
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
        data-status={CHECK_ID}
        tabIndex={-1}
        class={`mt-2 mb-0 flex items-center gap-1.5 text-[0.9rem] wrap-anywhere outline-none ${asked ? "font-medium" : problem || differs ? "text-destructive" : status === "declined" ? "text-muted-foreground" : ""}`}
        aria-live="polite"
      >
        {problem || differs ? (
          <Icon name={asked ? "bell" : "alert"} />
        ) : (
          status === "declined" && <Icon name="declined" />
        )}
        <span class="whitespace-pre-line">
          {straight
            ? t.send.straight.status
            : differs
              ? t.submit.check.differed
              : (problem ?? (held ? t.submit.check.held : statusOf(recipient, t.submit, usedUp)))}
        </span>
      </p>
      {status === "waiting" && !problem && <WaitingHint />}
      {recipient?.path && <PathNote path={recipient.path} straight={straight} />}
      {status === "receiving" && size > 0 && (
        <SentLine label={t.submit.progress} sent={sent} size={size} />
      )}
      {!usedUp && !closed && (
        <KeyCheck
          fingerprint={fingerprint}
          number={number}
          matched={matched}
          check={check}
          taken={status === "receiving" || status === "delivered"}
        />
      )}
      {hold?.comparable && (
        <div class="mt-auto flex justify-end pt-3">
          <Button variant={differs ? "outline" : "default"} onClick={onCompare}>
            {t.send.check.compare}
          </Button>
        </div>
      )}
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
