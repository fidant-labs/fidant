// The activity log of a request's link (lib/activity.ts), read off what its card's receive pages report.

import type { OpenPath } from "@fidant/transfer/peer";
import type { ReceiverEnd, ReceiverEvent } from "@fidant/transfer/receiver-controller";
import {
  type ActivityEvent,
  type ActivityLine,
  type ActivityLog,
  append,
  lineOf,
  REJOIN_MS,
  relabel,
  route,
} from "./activity.ts";

/** What a receive page reports of its request, one connection after another. */
export type RequestReport =
  | ReceiverEvent
  /** The data channel opened. `path` resolves later, even once the page is gone. */
  | { type: "connected"; path: Promise<OpenPath | undefined> }
  | { type: "receiving" }
  /** RECEIPT went out, which counts even if the connection ended first. */
  | { type: "received" }
  /** The connection, if there still is one, ended: as the controller says, or with its page. */
  | { type: "over"; end?: ReceiverEnd };

type Connection = {
  key: string;
  sender: number | undefined;
  /** The sender allowed our relay, so its page joins again by itself, before this time. */
  joining?: number | undefined;
  asked?: boolean;
  /** Its "connected" line, which names the route once that is known. */
  connected?: ActivityLine;
  route?: "direct" | "relay";
  receiving?: boolean;
  ended?: ActivityLine;
};

function endOf(connection: Connection, end: ReceiverEnd | undefined): ActivityEvent {
  // On a group's link "declined" is a sender cut for stalling, which nobody declined.
  if (end?.type === "declined" && connection.sender === undefined) {
    return "refused";
  }
  if (end?.type === "failed") {
    if (end.reason === "checksum") {
      return "damaged";
    }
    if (end.reason === "outdated" || end.reason === "peer-outdated") {
      return "outdated";
    }
  }
  return connection.receiving ? "broken" : connection.connected ? "ended" : "failed";
}

/**
 * Takes one receive page's reports and edits its card's log. `numberOf` gives a group's sender its
 * number, only for show: what belongs together is told by the page, never read back from the lines.
 */
export function requestReporter(
  edit: (change: (log: ActivityLog) => ActivityLog) => void,
  numberOf?: (key: string) => number,
): (report: RequestReport) => void {
  let now: Connection | undefined;
  const add = (event: ActivityEvent) => {
    const line = lineOf(event, Math.min(Date.now(), now?.joining ?? Infinity), now?.sender);
    edit((log) => append(log, line));
    return line;
  };
  const end = (how?: ReceiverEnd) => {
    if (now && !now.ended) {
      now.ended = add(endOf(now, how));
    }
  };
  const routed = (connection: Connection, path: OpenPath | undefined) => {
    // Once our relay carried files on this connection, leaving it gets no line (0181).
    if (!path || (path !== "relay" && connection.route === "relay" && connection.receiving)) {
      return;
    }
    const next = route(path);
    const { connected, route: last } = connection;
    connection.route = next;
    if (connected && !last) {
      edit((log) => relabel(log, connected, next));
    } else if (connected && last !== next && !connection.ended) {
      add(next);
    }
  };
  return (report) => {
    switch (report.type) {
      case "sender":
        if (now?.joining && !now.ended && now.key === report.key && Date.now() < now.joining) {
          now.joining = undefined;
        } else {
          end();
          now = { key: report.key, sender: numberOf?.(report.key) };
          add("opened");
        }
        break;
      case "relay-wait":
        if (now && !now.asked) {
          now.asked = true;
          add("asked");
        }
        break;
      case "relay-allowed":
        if (now && !now.ended) {
          const connection = now;
          const until = Date.now() + REJOIN_MS;
          connection.joining = until;
          setTimeout(() => now === connection && connection.joining === until && end(), REJOIN_MS);
        }
        break;
      case "connected":
        if (now) {
          const connection = now;
          connection.connected = add("connected");
          report.path.then(
            (path) => connection.route ?? routed(connection, path),
            () => {},
          );
        }
        break;
      case "path":
        if (now) {
          routed(now, report.path);
        }
        break;
      case "receiving":
        if (now && !now.receiving) {
          now.receiving = true;
          add("receiving");
        }
        break;
      case "received":
        if (now?.ended) {
          const { ended } = now;
          edit((log) => relabel(log, ended, "received"));
        } else if (now) {
          now.ended = add("received");
        }
        break;
      case "waiting":
        if (!now?.joining) {
          end();
        }
        break;
      case "over":
        end(report.end);
        break;
    }
  };
}
