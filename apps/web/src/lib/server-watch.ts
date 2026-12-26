// Says when a page's sockets have been without the server for LOST_AFTER_MS, which the page then
// shows in its LostServer bar. The send and submit pages have one socket (use-sender.ts), and the
// Request a file page one per waiting link (pages/request/RequestLink.tsx).

import type { RequestReport } from "./request-activity.ts";

/** How long the server may stay unreachable before the page says so: short drops (a server restart) reconnect quietly. */
const LOST_AFTER_MS = 10_000;

export type ServerWatch = {
  /** The socket of `source` closed or couldn't open, and it tries again. */
  lost(source?: unknown): void;
  /** The socket of `source` opened, or `source` needs the server no more. */
  clear(source?: unknown): void;
};

/** Calls `show(true)` once any source was lost for LOST_AFTER_MS, and `show(false)` once none is. */
export function serverWatch(show: (lost: boolean) => void): ServerWatch {
  const down = new Map<unknown, ReturnType<typeof setTimeout>>();
  return {
    lost(source) {
      if (!down.has(source)) {
        down.set(
          source,
          setTimeout(() => show(true), LOST_AFTER_MS),
        );
      }
    },
    clear(source) {
      clearTimeout(down.get(source));
      down.delete(source);
      if (down.size === 0) {
        show(false);
      }
    },
  };
}

/**
 * Passes one receive page's reports on to `report`, and tells `server` while that page waits
 * without the server: from the start of an attempt, whose socket may hang without closing, or from
 * a drop, until a socket opens, the sender's connection does, or the page stops waiting.
 */
export function watched(
  server: ServerWatch,
  report: (report: RequestReport) => void,
): (report: RequestReport) => void {
  const source = {};
  return (event) => {
    switch (event.type) {
      case "socket-connecting":
        server.lost(source);
        break;
      case "socket-closed":
        if (event.retries) {
          server.lost(source);
        }
        break;
      case "socket-open":
      case "connected":
      case "over":
        server.clear(source);
        break;
    }
    report(event);
  };
}
