import {
  CHECK_ATTEMPTS,
  CHECK_LIMIT,
  INTERRUPTED,
  LINK_CLOSED,
  RECIPIENT_OUTDATED,
  type Recipient,
  SENDER_OUTDATED,
  TOO_SLOW,
  TOO_SMALL_FOR_TEXT,
} from "@fidant/transfer/sender-state";
import type { Messages } from "../../i18n/site-en.ts";

type Submit = Messages["submit"];

type Ending = keyof Submit["status"]["next"];

/** How a submission ended and what happens next: a used-up link (0157) never retries, so it says so instead. */
function ended(t: Submit, key: Ending, usedUp: boolean, unconfirmed = false): string {
  const { status } = t;
  const stopped = key === "tooSlow" || key === "tooSlowOrBig";
  const nothing = stopped && !unconfirmed ? ` ${status.nothingDelivered}` : "";
  return `${status[key]}${nothing}${key === "tooSlowOrBig" ? "\n" : " "}${usedUp ? status.usedUp(CHECK_ATTEMPTS) : status.next[key]}`;
}

/**
 * What went wrong with the connection or the transfer, or the question about our relay. Undefined
 * while all is well. `files`: the submission holds a file, so it can have been too large (0222).
 */
export function problemOf(
  r: Recipient | undefined,
  t: Submit,
  usedUp: boolean,
  files = false,
): string | undefined {
  const { status } = t;
  if (!r) {
    return undefined;
  }
  if (r.ask !== undefined) {
    return r.unconfirmed ? status.askAgain : status.ask;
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
    case CHECK_LIMIT:
      return status.usedUp(CHECK_ATTEMPTS);
    case TOO_SLOW:
      return ended(t, files ? "tooSlowOrBig" : "tooSlow", usedUp, r.unconfirmed);
    case TOO_SMALL_FOR_TEXT:
      return ended(t, "unsendable", usedUp);
    case LINK_CLOSED:
      return `${status.closed} ${status.closedNext}`;
    case SENDER_OUTDATED:
      return t.outdated;
    case RECIPIENT_OUTDATED:
      return status.requesterOutdated;
    default:
      return ended(t, "failed", usedUp);
  }
}

/**
 * That the submission may have arrived, for as long as that is all the page knows: from when an
 * attempt was lost after all of it went out until one is confirmed or the submission is removed.
 */
export function arrivalOf(r: Recipient | undefined, { status }: Submit): string | undefined {
  // A closed link's own sentence says that it wasn't confirmed.
  if (!r?.unconfirmed || r.status === "delivered" || r.error === LINK_CLOSED) {
    return undefined;
  }
  // The status is then about a try that didn't deliver it, which only an earlier one can have.
  const missed = r.status === "declined" || (r.status === "failed" && r.error !== CHECK_LIMIT);
  return missed ? status.earlier : status.unconfirmed;
}

export function statusOf(r: Recipient | undefined, t: Submit, usedUp: boolean): string {
  const { status } = t;
  if (!r) {
    return status.waiting;
  }
  switch (r.status) {
    case "declined":
      return ended(t, "declined", usedUp);
    // A request never runs the send page's check, which "checking" belongs to.
    case "connecting":
    case "checking":
      return status.connecting;
    default:
      return status[r.status];
  }
}
