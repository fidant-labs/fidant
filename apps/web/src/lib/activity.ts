// The activity log on a link's card (decision 0177), as the send page (send-activity.ts) and the
// request page (request-activity.ts) both keep it: one timestamped line per event, in the page's own
// state. Only event names, times and a group's sender numbers: no name, address, link or file.

import type { OpenPath } from "@fidant/transfer/peer";
import type { TransferText } from "../i18n/site-transfer-en.ts";

export type ActivityEvent = keyof TransferText["activity"]["events"];

/** `id` stays with a line as older ones go. `sender`: which of a group request's senders, from 1. */
export type ActivityLine = {
  id: number;
  at: number;
  event: ActivityEvent;
  sender?: number | undefined;
};
export type ActivityLog = readonly ActivityLine[];

/** Anyone with a link can open it again and again, so the oldest lines go first, which can be the start of a connection still open. */
export const MAX_LINES = 500;

/**
 * How long after our relay was allowed the other page has to join again by itself, which it does at
 * once. A later join is a new opening.
 */
export const REJOIN_MS = 10_000;

let made = 0;
export const lineOf = (event: ActivityEvent, at: number, sender?: number): ActivityLine => ({
  id: ++made,
  at,
  event,
  sender,
});

export const append = (log: ActivityLog, line: ActivityLine): ActivityLog => [
  ...log.slice(1 - MAX_LINES),
  line,
];

/** The log with `line` saying `event`, unless the line has gone. */
export const relabel = (log: ActivityLog, line: ActivityLine, event: ActivityEvent): ActivityLog =>
  log.map((each) => (each === line ? { ...line, event } : each));

/** A direct connection over a public address is direct, as on the card. */
export const route = (path: OpenPath) => (path === "relay" ? "relay" : "direct");
