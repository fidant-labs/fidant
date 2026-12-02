// The terminal side of `fidant <file>` without the menu (--print-links, 0057): prints the link
// on stdout and status and progress on stderr, and turns the outcome into an exit code. For a
// secret text it prints no progress, since that would show the secret's length, and never the
// secret itself.

import { formatBytes } from "./menu-view.ts";
import { printable } from "./printable.ts";
import { send } from "./send.ts";
import type { SenderInput, SenderSeams } from "./sender.ts";

/** Where the command writes: the link to `out`, everything else to `err`. */
export type SendIO = {
  out(line: string): void;
  err: { write(text: string): void; isTTY?: boolean };
};

const processIO: SendIO = {
  out: (line) => console.log(line),
  err: process.stderr,
};

/** What the command prints when the connection can't carry the secret text in one chunk. */
export const UNSENDABLE =
  "The secret wasn't sent, because its length would have shown on this connection.";

/** Sends the file at `path`, or the secret `text` (checked by secretProblem), and returns the exit code. */
export async function runSend(
  options: SenderInput & {
    origin: string;
    signalingUrl: string;
    /** How long to wait for a recipient to start the download (see send.ts), validated by waitMilliseconds. */
    waitMs: number;
    relay?: boolean;
    /** The sender's own name, checked by fromProblem. */
    from?: string;
    /** For tests: stdout and stderr, and the sender's seams. */
    io?: SendIO;
    sender?: SenderSeams;
  },
): Promise<number> {
  const { out, err } = options.io ?? processIO;
  const secret = options.text !== undefined;
  const what = secret ? "secret" : "file";
  const input: SenderInput = secret ? { text: options.text } : { path: options.path };
  const log = (line: string) => err.write(`${printable(line)}\n`);
  let shown = -1;
  const outcome = await send({
    ...input,
    origin: options.origin,
    signalingUrl: options.signalingUrl,
    relay: options.relay ?? false,
    ...(options.from && { from: options.from }),
    waitMs: options.waitMs,
    log,
    ...(options.sender && { sender: options.sender }),
    onLink(url) {
      // The link carries the recipient's key: it goes to stdout only, once, and only with
      // --print-links into a pipe or a file (0057, link-output.ts).
      out(url);
      log("Send this link to the recipient. Waiting for them to open it…");
    },
    onProgress(sent, size) {
      if (secret) {
        return;
      }
      const percent = size === 0 ? 100 : Math.floor((sent / size) * 100);
      if (err.isTTY) {
        // \x1b[K clears what a longer line before it left at the end.
        err.write(`\rSent ${formatBytes(sent)} of ${formatBytes(size)} (${percent}%)\x1b[K`);
      } else if (percent >= shown + 10 || (percent === 100 && shown !== 100)) {
        shown = percent;
        log(`Sent ${formatBytes(sent)} of ${formatBytes(size)} (${percent}%)`);
      }
    },
  });
  if (err.isTTY && !secret) {
    err.write("\n");
  }
  switch (outcome) {
    case "delivered":
      log("Delivered: the recipient's checksum matches.");
      return 0;
    case "declined":
      log(`The recipient declined the ${what}.`);
      return 1;
    case "mismatch":
      log("The recipient's checksum did not match.");
      return 1;
    case "timeout":
      log(`Nobody took the ${what} in time.`);
      return 1;
    case "unsendable":
      log(UNSENDABLE);
      return 1;
    case "failed":
      log("The transfer failed.");
      return 1;
  }
}
