// The activity logs of the send page's links (lib/activity.ts), read off what each action changed.

import {
  isActive,
  type Recipient,
  type SenderAction,
  type SenderState,
} from "@fidant/transfer/sender-state";
import {
  type ActivityEvent,
  type ActivityLog,
  append,
  lineOf,
  REJOIN_MS,
  relabel,
  route,
} from "./activity.ts";

/** By recipient name, which is unique and survives a link swap. */
export type ActivityLogs = ReadonlyMap<string, ActivityLog>;

/** How an attempt that was in `status` ended. Not read from its error, which a link that locks at once replaces. */
function endOf(status: Recipient["status"], action: SenderAction): ActivityEvent {
  switch (action.type) {
    case "receipt":
      return action.match ? "delivered" : "damaged";
    case "check-differs":
      return "differed";
    case "unsendable":
      return "unsent";
    case "outdated":
      return "outdated";
    case "declined":
      return status === "receiving" ? "interrupted" : "declined";
    case "timeout":
      return status === "checking" ? "expired" : "failed";
    default:
      return status === "connecting" ? "failed" : status === "receiving" ? "interrupted" : "ended";
  }
}

const dead = (r: Recipient) => r.locked === true || r.unbound === true;

/** What `action` did to a link, in order. */
function sendEvents(a: Recipient, b: Recipient, action: SenderAction): ActivityEvent[] {
  const events: ActivityEvent[] = [];
  if (action.type === "allow") {
    events.push("allowed");
  } else if (a.ask !== undefined && b.ask === undefined) {
    // Whoever waited for our relay left.
    events.push("failed");
  }
  if (isActive(a) && !isActive(b)) {
    if (action.type !== "stalled" || dead(b)) {
      events.push(endOf(a.status, action));
    } else {
      events.push("asked", ...(b.ask === undefined ? (["allowed"] as const) : []));
    }
  } else if (a.status !== b.status) {
    if (b.status === "connecting") {
      events.push("opened");
    } else if (a.status === "connecting") {
      events.push(b.path ? route(b.path) : "connected");
    } else if (a.status === "checking") {
      events.push("confirmed");
    } else if (b.status === "receiving") {
      events.push("sending");
    }
  }
  // A delivered link was used up already.
  if (dead(b) && !dead(a) && b.status !== "delivered") {
    events.push("closed");
  }
  return events;
}

function nextLog(
  log: ActivityLog,
  a: Recipient | undefined,
  b: Recipient,
  action: SenderAction,
  at: number,
): ActivityLog {
  // A refused email swaps in a fresh link.
  if (!a || a.linkId !== b.linkId) {
    return append(log, lineOf("created", at));
  }
  // The connection's own route, not the card's. One read before the channel opened waits for its
  // line: the newest one is an older attempt's.
  if (action.type === "path" && b.attempt) {
    const line = log.findLast(({ event }) => /^(connected|direct|relay)$/.test(event));
    const next = action.path && route(action.path);
    if (!next || b.status === "connecting" || line?.event === next) {
      return log;
    }
    if (line?.event === "connected") {
      return relabel(log, line, next);
    }
    // Once our relay carried files on this connection, leaving it gets no line (0181).
    return isActive(b) && (b.status !== "receiving" || next === "relay")
      ? append(log, lineOf(next, at))
      : log;
  }
  const last = log.at(-1);
  const rejoins = last?.event === "allowed" && at - last.at < REJOIN_MS;
  return sendEvents(a, b, action)
    .filter((event) => event !== "opened" || !rejoins)
    .reduce((lines, event) => append(lines, lineOf(event, at)), log);
}

/** The send page's logs after one action. A removed recipient's log goes with it. */
export function nextSendLogs(
  logs: ActivityLogs,
  before: SenderState,
  after: SenderState,
  action: SenderAction,
  at: number,
): ActivityLogs {
  const unchanged = new Set(before.recipients);
  return new Map(
    after.recipients.map((b) => {
      const log = logs.get(b.name) ?? [];
      const a = unchanged.has(b) ? b : before.recipients.find((r) => r.name === b.name);
      return [b.name, a === b ? log : nextLog(log, a, b, action, at)];
    }),
  );
}
