// The activity log on a link's card (decision 0177), as the send page (send-activity.ts) and the
// request page (request-activity.ts) both keep it: one timestamped line per event, in the page's own
// state. Only event names, times and a group's sender numbers: no name, address, link or file.

import type { OpenPath } from "@fidant/transfer/peer";
import { useEffect, useState } from "preact/hooks";
import type { ActivityEvent } from "../i18n/activity.ts";

/** `sender`: which of a group request's senders, from 1. */
export type ActivityLine = { at: number; event: ActivityEvent; sender?: number | undefined };
export type ActivityLog = readonly ActivityLine[];

/** Anyone with a link can open it again and again, so the oldest lines go first, which can be the start of a connection still open. */
export const MAX_LINES = 500;

export const append = (log: ActivityLog, line: ActivityLine): ActivityLog => [
  ...log.slice(1 - MAX_LINES),
  line,
];

/** The log with `line` saying `event`, unless the line has gone. */
export const relabel = (log: ActivityLog, line: ActivityLine, event: ActivityEvent): ActivityLog =>
  log.map((each) => (each === line ? { ...line, event } : each));

/** A direct connection over a public address is direct, as on the card. */
export const route = (path: OpenPath) => (path === "relay" ? "relay" : "direct");

/**
 * The log's button and dialog, loaded with every page that has cards, so the request for them says
 * nothing of what its user does. Undefined until then, and if they can't load: a card then shows no button.
 */
export function useActivityView() {
  const [view, setView] = useState<typeof import("../components/ActivityLog.tsx")>();
  useEffect(() => {
    import("../components/ActivityLog.tsx").then(setView, () => {});
  }, []);
  return view;
}
