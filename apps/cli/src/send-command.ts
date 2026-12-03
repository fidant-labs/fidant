// The terminal side of `fidant <file>` without the menu (--print-links, 0061): prints the link,
// or one name<TAB>link line per --to name (0070), on stdout and status and progress on stderr,
// and turns the outcomes into one exit code. For a secret text it prints no progress, since that
// would show the secret's length, and never the secret itself. A frame version mismatch gets the
// menu's words (menu-view.ts), as a sentence.

import { EXIT, SEVERITY, SIGNAL_EXIT } from "./exit-codes.ts";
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

/**
 * Sends the file at `path`, or the secret `text` (checked by secretProblem), on one link, or one
 * per name (checked by namesProblem), and returns the exit code.
 */
export async function runSend(
  options: SenderInput & {
    origin: string;
    signalingUrl: string;
    /** How long to wait for each recipient to start the download (see send.ts), validated by waitMilliseconds. */
    waitMs: number;
    relay?: boolean;
    /** The sender's own name, checked by fromProblem. */
    from?: string;
    /** The --to names, trimmed. Empty: one unnamed link, printed bare. */
    names?: readonly string[];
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
  const names = options.names ?? [];
  const named = names.length > 0;
  const log = (line: string) => err.write(`${printable(line)}\n`);
  const upgrade = () => options.upgrade ?? upgradeHow(installKind());
  // The last 10 % step each link's progress line showed.
  const shown = new Map<string, number>();
  let linked = 0;
  // A signal ends the run through send()'s abort, so the sender closes its socket with 1000
  // (capped at CLOSE_WAIT_MS) rather than leaving the server a 1006 (0033), and the command
  // exits 128 plus the signal's number, as the menu does, with no end line.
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
  let results: Awaited<ReturnType<typeof send>>;
  try {
    results = await send({
      ...input,
      origin: options.origin,
      signalingUrl: options.signalingUrl,
      relay: options.relay ?? false,
      ...(options.from && { from: options.from }),
      waitMs: options.waitMs,
      names,
      log,
      ...(options.sender && { sender: options.sender }),
      onLink(name, url) {
        // The link carries the recipient's key: it goes to stdout only, once, and only with
        // --print-links into a pipe or a file (0061, link-output.ts). A name has no tab or line
        // break (namesProblem), so each line splits at its one tab.
        out(named ? `${name}\t${url}` : url);
        linked += 1;
        if (names.length > 1) {
          if (linked === names.length) {
            log("Send each link to its recipient. Waiting for them to open it…");
          }
        } else {
          log("Send this link to the recipient. Waiting for them to open it…");
        }
      },
      onProgress(name, sent, size) {
        if (secret) {
          return;
        }
        const percent = size === 0 ? 100 : Math.floor((sent / size) * 100);
        const line = `Sent ${formatBytes(sent)} of ${formatBytes(size)} (${percent}%)`;
        if (err.isTTY && !named) {
          // \x1b[K clears what a longer line before it left at the end.
          err.write(`\r${line}\x1b[K`);
          return;
        }
        // Several links' progress can't share one rewritten line, so named links always get
        // a line per 10 % step.
        const last = shown.get(name) ?? -1;
        if (percent >= last + 10 || (percent === 100 && last !== 100)) {
          shown.set(name, percent);
          log(named ? `${name}: ${line}` : line);
        }
      },
      onEnd(name, outcome) {
        // A signal's abort ends every recipient as failed; that is no recipient's end to report.
        if (named && !signalled) {
          log(`${name}: ${namedMessageFor(outcome, what, upgrade())}`);
        }
      },
      signal: abort.signal,
    });
  } finally {
    for (const signal of Object.keys(SIGNAL_EXIT)) {
      events.off(signal, onSignal);
    }
  }
  if (signalled) {
    if (err.isTTY && !secret && !named) {
      err.write("\n");
    }
    return SIGNAL_EXIT[signalled];
  }
  if (named) {
    return combinedExitCode(results.map((result) => result.outcome));
  }
  if (err.isTTY && !secret) {
    err.write("\n");
  }
  // One unnamed link gives exactly one result.
  const outcome = results[0]?.outcome ?? "failed";
  log(messageFor(outcome, what, upgrade()));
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

/** A named recipient's end line, after its name; `what` is "file" or "secret", `upgrade` from upgradeHow. */
function namedMessageFor(outcome: SendOutcome, what: string, upgrade: string): string {
  switch (outcome) {
    case "delivered":
      return "delivered, the checksum matches.";
    case "declined":
      return `declined the ${what}.`;
    case "mismatch":
      return "the checksum did not match.";
    case "timeout":
      return `nobody took the ${what} in time.`;
    case "unsendable":
      return UNSENDABLE;
    case "outdated":
      return `${senderOutdatedWords(upgrade)}.`;
    case "peer-outdated":
      return `${RECIPIENT_OUTDATED_WORDS}.`;
    case "failed":
      return "the transfer failed.";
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

/**
 * The run's exit code for every recipient's outcome (docs/decisions/0070-several-recipients-without-the-menu.md):
 * 0 only when every one was delivered, else the most severe of their codes.
 */
export function combinedExitCode(outcomes: readonly SendOutcome[]): number {
  const codes = new Set(outcomes.map(exitCodeFor));
  if (codes.size === 0) {
    // No recipient at all is not a delivery.
    return EXIT.failed;
  }
  return SEVERITY.find((code) => codes.has(code)) ?? EXIT.delivered;
}
