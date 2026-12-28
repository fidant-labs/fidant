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
function ended(t: Submit, key: Ending, usedUp: boolean): string {
  const { status } = t;
  return `${status[key]}${key === "tooSlowOrBig" || key === "declinedOrBig" ? "\n" : " "}${usedUp ? status.usedUp(CHECK_ATTEMPTS) : status.next[key]}`;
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
      return r.unconfirmed ? status.unconfirmed : status.interrupted;
    case CHECK_LIMIT:
      return status.usedUp(CHECK_ATTEMPTS);
    case TOO_SLOW:
      return ended(t, files ? "tooSlowOrBig" : "tooSlow", usedUp);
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

/** `files` as for problemOf: the requester's CLI declines a submission that is too large by itself (0241). */
export function statusOf(
  r: Recipient | undefined,
  t: Submit,
  usedUp: boolean,
  files = false,
): string {
  const { status } = t;
  if (!r) {
    return status.waiting;
  }
  switch (r.status) {
    case "declined":
      return ended(t, files ? "declinedOrBig" : "declined", usedUp);
    // A request never runs the send page's check, which "checking" belongs to.
    case "connecting":
    case "checking":
      return status.connecting;
    default:
      return status[r.status];
  }
}
