// Watches one receive page's socket for the Request a file page's LostServer bar.

import type { ServerWatch } from "@fidant/transfer/server-watch";
import type { RequestReport } from "./request-activity.ts";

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
