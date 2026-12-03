// The terminal side of `fidant <file>` without the menu (--print-links, 0061): prints the link
// on stdout and status and progress on stderr, and turns the outcome into an exit code. For a
// secret text it prints no progress, since that would show the secret's length, and never the
// secret itself. A frame version mismatch gets the menu's words (menu-view.ts), as a sentence.

import { EXIT, SIGNAL_EXIT } from "./exit-codes.ts";
import { installKind, upgradeHow } from "./install.ts";
import { formatBytes, RECIPIENT_OUTDATED_WORDS, senderOutdatedWords } from "./menu-view.ts";
import { printable } from "./printable.ts";
import { type SendOutcome, send } from "./send.ts";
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
    /** How to upgrade this command (install.ts's upgradeHow); by default for how this copy was installed. */
    upgrade?: string;
    /** For tests: stdout and stderr, and the sender's seams. */
    io?: SendIO;
    sender?: SenderSeams;
    /** For tests: where SIGHUP, SIGINT and SIGTERM arrive; `process` by default. */
    events?: Pick<NodeJS.Process, "once" | "off">;
  },
): Promise<number> {
  const { out, err } = options.io ?? processIO;
  const secret = options.text !== undefined;
  const what = secret ? "secret" : "file";
  const input: SenderInput = secret ? { text: options.text } : { path: options.path };
  const log = (line: string) => err.write(`${printable(line)}\n`);
  let shown = -1;
  // A signal ends the run through send()'s abort, so the sender closes its socket with 1000
  // (capped at CLOSE_WAIT_MS) rather than leaving the server a 1006 (0033), and the command
  // exits 128 plus the signal's number, as the menu does, with no outcome line.
  const events = options.events ?? process;
  const abort = new AbortController();
  let signalled: keyof typeof SIGNAL_EXIT | undefined;
  const onSignal = (signal: NodeJS.Signals) => {
    signalled ??= signal as keyof typeof SIGNAL_EXIT;
    abort.abort();
  };
  for (const signal of Object.keys(SIGNAL_EXIT)) {
    events.once(signal, onSignal);
  }
  let outcome: SendOutcome;
  try {
    outcome = await send({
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
        // --print-links into a pipe or a file (0061, link-output.ts).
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
      signal: abort.signal,
    });
  } finally {
    for (const signal of Object.keys(SIGNAL_EXIT)) {
      events.off(signal, onSignal);
    }
  }
  if (err.isTTY && !secret) {
    err.write("\n");
  }
  if (signalled) {
    return SIGNAL_EXIT[signalled];
  }
  log(messageFor(outcome, what, options.upgrade ?? upgradeHow(installKind())));
  return exitCodeFor(outcome);
}

/** The menu's words as a sentence: a capital first letter and a full stop. */
function sentence(words: string): string {
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
}

/** The stderr line for each outcome; `what` is "file" or "secret", `upgrade` from upgradeHow. */
function messageFor(outcome: SendOutcome, what: string, upgrade: string): string {
  switch (outcome) {
    case "delivered":
      return "Delivered: the recipient's checksum matches.";
    case "declined":
      return `The recipient declined the ${what}.`;
    case "mismatch":
      return "The recipient's checksum did not match.";
    case "timeout":
      return `Nobody took the ${what} in time.`;
    case "unsendable":
      return UNSENDABLE;
    case "outdated":
      return sentence(senderOutdatedWords(upgrade));
    case "peer-outdated":
      return sentence(RECIPIENT_OUTDATED_WORDS);
    case "failed":
      return "The transfer failed.";
  }
}

/** The exit code for each outcome without the menu (docs/decisions/0057-command-exit-codes.md). */
export function exitCodeFor(outcome: SendOutcome): number {
  switch (outcome) {
    case "delivered":
      return EXIT.delivered;
    case "declined":
      return EXIT.declined;
    case "mismatch":
    case "unsendable":
    case "outdated":
    case "peer-outdated":
    case "failed":
      return EXIT.failed;
    case "timeout":
      return EXIT.timeout;
  }
}
