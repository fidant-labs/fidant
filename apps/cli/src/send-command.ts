// The terminal side of `fidant <file>` without the menu (-y): prints the link on stdout and status and
// progress on stderr, and turns the outcome into an exit code.

import { formatBytes } from "./menu-view.ts";
import { printable } from "./printable.ts";
import { send } from "./send.ts";

export async function runSend(options: {
  path: string;
  origin: string;
  /** How long to wait while nobody is on the link, validated by waitMilliseconds. */
  waitMs: number;
  relay?: boolean;
}): Promise<number> {
  const log = (line: string) => console.error(printable(line));
  let shown = -1;
  const outcome = await send({
    path: options.path,
    origin: options.origin,
    relay: options.relay ?? false,
    waitMs: options.waitMs,
    log,
    onLink(url) {
      // The link carries the recipient's key (FID-516): it goes to stdout only, once.
      console.log(url);
      log("Send this link to the recipient. Waiting for them to open it…");
    },
    onProgress(sent, size) {
      const percent = size === 0 ? 100 : Math.floor((sent / size) * 100);
      if (process.stderr.isTTY) {
        // \x1b[K clears what a longer line before it left at the end.
        process.stderr.write(
          `\rSent ${formatBytes(sent)} of ${formatBytes(size)} (${percent}%)\x1b[K`,
        );
      } else if (percent >= shown + 10 || (percent === 100 && shown !== 100)) {
        shown = percent;
        log(`Sent ${formatBytes(sent)} of ${formatBytes(size)} (${percent}%)`);
      }
    },
  });
  if (process.stderr.isTTY) {
    process.stderr.write("\n");
  }
  switch (outcome) {
    case "delivered":
      log("Delivered: the recipient's checksum matches.");
      return 0;
    case "declined":
      log("The recipient declined the file.");
      return 1;
    case "mismatch":
      log("The recipient's checksum did not match.");
      return 1;
    case "timeout":
      log("Nobody took the file in time.");
      return 1;
    case "failed":
      log("The transfer failed.");
      return 1;
  }
}
