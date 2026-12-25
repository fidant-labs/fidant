// The activity logs of the send page's links (lib/activity.ts), read off what each action changed.

import {
  CHECK_DIFFERS,
  CHECK_EXPIRED,
  CHECK_LIMIT,
  CHECKSUM_MISMATCH,
  FILE_LOST,
  INTERRUPTED,
  RECIPIENT_OUTDATED,
  type Recipient,
  type RecipientError,
  SENDER_OUTDATED,
  type SenderState,
  TOO_SLOW,
  TOO_SMALL_FOR_TEXT,
} from "@fidant/transfer/sender-state";
import type { ActivityEvent } from "../i18n/activity.ts";
import { type ActivityLog, append, route } from "./activity.ts";

/** By recipient name, which is unique and survives a link swap. */
export type ActivityLogs = ReadonlyMap<string, ActivityLog>;

const ERRORS: Record<RecipientError, ActivityEvent> = {
  [INTERRUPTED]: "interrupted",
  [CHECKSUM_MISMATCH]: "damaged",
  [CHECK_DIFFERS]: "differed",
  [CHECK_EXPIRED]: "expired",
  [SENDER_OUTDATED]: "outdated",
  [RECIPIENT_OUTDATED]: "outdated",
  [TOO_SMALL_FOR_TEXT]: "unsent",
  [CHECK_LIMIT]: "closed",
  [FILE_LOST]: "closed",
  [TOO_SLOW]: "closed",
};

function sendEvent(
  a: Recipient | undefined,
  b: Recipient,
  last: ActivityEvent | undefined,
): ActivityEvent | undefined {
  // A refused email swaps in a fresh link.
  if (!a || a.linkId !== b.linkId) {
    return "created";
  }
  if (b.error && b.error !== a.error) {
    return ERRORS[b.error];
  }
  if (b.relay && !a.relay) {
    return "allowed";
  }
  if (b.path && (!a.path || route(b.path) !== route(a.path))) {
    return route(b.path);
  }
  if (a.status === b.status) {
    return undefined;
  }
  switch (b.status) {
    case "connecting":
      // The recipient's page joins again by itself once the relay is allowed.
      return last === "allowed" ? undefined : "opened";
    case "offered":
      return a.status === "checking" ? "confirmed" : undefined;
    case "receiving":
      return "sending";
    case "waiting":
      return b.ask ? "asked" : a.status === "connecting" ? "failed" : "ended";
    case "delivered":
    case "declined":
      return b.status;
    default:
      return undefined;
  }
}

/** The send page's logs after one action. A removed recipient's log goes with it. */
export function nextSendLogs(
  logs: ActivityLogs,
  before: SenderState,
  after: SenderState,
  at: number,
): ActivityLogs {
  return new Map(
    after.recipients.map((b) => {
      const log = logs.get(b.name) ?? [];
      const a = before.recipients.find((r) => r.name === b.name);
      const event = a === b ? undefined : sendEvent(a, b, log.at(-1)?.event);
      return [b.name, event ? append(log, { at, event }) : log];
    }),
  );
}
