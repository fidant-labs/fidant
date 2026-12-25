// The activity log of a request's link (lib/activity.ts), read off what its card and receive page report.

import type { OpenPath } from "@fidant/transfer/peer";
import type { ReceiverEvent } from "@fidant/transfer/receiver-controller";
import type { ActivityEvent } from "../i18n/activity.ts";
import { type ActivityLog, append, route } from "./activity.ts";

/** What a request's card and its receive page report. "over": the connection ended, for whatever reason. */
export type RequestReport =
  | ReceiverEvent["type"]
  | OpenPath
  | "created"
  | "confirmed"
  | "differed"
  | "receiving"
  | "received"
  | "refused"
  | "outdated"
  | "damaged"
  | "over";

const ENDS: ReadonlySet<ActivityEvent> = new Set([
  "failed",
  "ended",
  "broken",
  "received",
  "refused",
  "outdated",
  "damaged",
]);

/** The event a report makes, given the events of its sender's connection so far, or none. */
function requestEvent(
  report: RequestReport,
  events: readonly ActivityEvent[],
): ActivityEvent | undefined {
  const connected = events.length > 0 && !events.some((event) => ENDS.has(event));
  switch (report) {
    case "created":
    case "confirmed":
    case "differed":
      return report;
    case "connecting":
      // Again after the relay was allowed: the sender's page joined by itself.
      return connected ? undefined : "opened";
    case "relay-wait":
      return events.includes("asked") ? undefined : "asked";
    case "direct":
    case "stun":
    case "relay":
      return events.findLast((event) => event === "direct" || event === "relay") === route(report)
        ? undefined
        : route(report);
    case "receiving":
      return events.includes("receiving") ? undefined : "receiving";
    case "received":
      return "received";
    case "refused":
    case "outdated":
    case "damaged":
      return connected ? report : undefined;
    case "waiting":
    case "over":
      // The attempt that waits on our relay ends as the sender allows it, and the next one goes on.
      if (!connected || (report === "waiting" && events.at(-1) === "asked")) {
        return undefined;
      }
      return events.includes("receiving")
        ? "broken"
        : events.includes("direct") || events.includes("relay")
          ? "ended"
          : "failed";
    default:
      return undefined;
  }
}

/** A request card's log after one report, from a group's `sender` or a one-person link's. */
export function nextRequestLog(
  log: ActivityLog,
  report: RequestReport,
  at: number,
  sender?: number,
): ActivityLog {
  const own = log.filter((line) => line.sender === sender).map((line) => line.event);
  const opened = own.lastIndexOf("opened");
  const event = requestEvent(report, opened < 0 ? [] : own.slice(opened));
  return event ? append(log, { at, event, sender }) : log;
}
