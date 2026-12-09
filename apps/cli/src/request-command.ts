// The terminal side of `fidant request [<folder>]` (0106): makes a request link, prints it as
// stdout's first line, receives one file on it (receiver.ts) and prints the saved file's absolute
// path as stdout's second line, only once its checksum matched. Status and progress go to stderr,
// every string from the sender through printable(). --wait times only the wait for a sender to
// be accepted, never a transfer under way. With --check it asks on the terminal whether each
// connection's safety number matches (check-prompt.ts, 0126), and each question starts a full
// --wait window.

import { createRequest } from "@fidant/transfer/request";
import { askMatch, type CheckPromptOptions } from "./check-prompt.ts";
import { EXIT, SIGNAL_EXIT } from "./exit-codes.ts";
import { idleTimer } from "./idle-timer.ts";
import { installKind, upgradeHow } from "./install.ts";
import { printable } from "./printable.ts";
import { type ReceiverEnd, type ReceiverEvent, receiveRequest } from "./receiver.ts";
import type { SendIO } from "./send-command.ts";
import { formatBytes } from "./send-words.ts";

const processIO: SendIO = {
  out: (line) => console.log(line),
  err: process.stderr,
};

/** What the CLI prints when another sender's key comes after the first one's (0106). */
export const TAKEN =
  "Another sender connected to this request; run fidant request again for a new link.";

/** What the CLI prints for a server from before 0074, which can't hold a request (0084 point 8). */
export const OLD_SERVER = "The server can't hold requests yet.";

/** Makes the request, waits for one file and saves it in `folder`; returns the exit code. */
export async function runRequest(options: {
  origin: string;
  signalingUrl: string;
  /** An existing, writable folder, as realpath gave it. */
  folder: string;
  /** How long to wait for a sender to be accepted, validated by waitMilliseconds. */
  waitMs: number;
  /**
   * With --check: the terminal to answer on. main.ts passes it only when stdin and stderr are
   * terminals and the CLI runs in the foreground; without it, stdin is never touched.
   */
  keys?: CheckPromptOptions["stdin"];
  /** How to upgrade this CLI (install.ts's upgradeHow); by default for how this copy was installed. */
  upgrade?: string;
  /** For tests: stdout and stderr, the request and the receiver. */
  io?: SendIO;
  create?: typeof createRequest;
  receive?: typeof receiveRequest;
  /** For tests: where SIGHUP, SIGINT and SIGTERM arrive, and crashes at a question; `process` by default. */
  events?: Pick<NodeJS.Process, "on" | "off">;
}): Promise<number> {
  const { out, err } = options.io ?? processIO;
  const log = (line: string) => err.write(`${printable(line)}\n`);
  const { keys } = options;
  const events = options.events ?? process;
  const request = await (options.create ?? createRequest)(options.origin);
  // Holds only the request's public key, no secret (0071).
  out(request.url);

  let waited = false;
  let signalled: keyof typeof SIGNAL_EXIT | undefined;
  let shown = -1;
  let size = 0;
  let timedOut = false;
  /** Whether the last safety number was confirmed; undefined before the first question. */
  let confirmed: boolean | undefined;
  /** The last question's connection ended before an answer. */
  let unanswered = false;
  const receiver = (options.receive ?? receiveRequest)({
    request,
    folder: options.folder,
    signalingUrl: options.signalingUrl,
    onEvent: (event: ReceiverEvent) => {
      switch (event.type) {
        case "waiting":
          if (unanswered) {
            // Said here, not when the question closes: only a sender who left brings the run back
            // here, while Ctrl-C, a signal, --wait and a lost connection end it.
            unanswered = false;
            waited = false;
            log("The sender disconnected before you answered.");
          }
          // Each new attempt parks again; once is enough to say.
          if (!waited) {
            waited = true;
            log("Send this link to the sender. Waiting for a sender…");
          }
          break;
        case "sender-key":
          // The accept: from here on the transfer is under way (0114 point 7).
          timer.stop();
          log(`Sender's key fingerprint: ${event.fingerprint}`);
          log("Compare it with the one the sender's fidant submit or request page shows.");
          break;
        case "relay-wait":
          log("Waiting for the sender to allow our relay…");
          break;
        case "offer":
          size = event.size;
          log(`File: ${event.name}`);
          log(`Size: ${formatBytes(event.size)}`);
          if (event.from) {
            log(`From ${event.from} (not verified)`);
          }
          break;
        case "progress": {
          const percent = size === 0 ? 100 : Math.floor((event.bytes / size) * 100);
          if (percent >= shown + 10 || (percent === 100 && shown !== 100)) {
            shown = percent;
            log(`Received ${formatBytes(event.bytes)} of ${formatBytes(size)} (${percent}%)`);
          }
          break;
        }
      }
    },
    ...(keys && {
      confirm: async (number: string, signal: AbortSignal) => {
        timer.update(true);
        confirmed = false;
        confirmed = await askMatch(number, signal, {
          stdin: keys,
          stderr: err,
          events,
          exit: (code) => process.exit(code),
          // Both stop the receiver at once, which aborts `signal`, so neither reads as "it differs".
          onQuit: () => onSignal("SIGINT"),
          onUnreadable() {
            log("The terminal can't be read, so the safety number can't be confirmed.");
            void receiver.stop();
          },
        });
        unanswered = !confirmed && signal.aborted;
        return confirmed;
      },
    }),
  });
  const timer = idleTimer(options.waitMs, () => {
    timedOut = true;
    void receiver.stop();
  });
  // A signal stops the receiver, which closes its socket with 1000 and removes a partial file.
  // `on`, not `once`: a repeat while it winds down must not reach the default action, which would
  // kill the process and leave the partial file. The finally block removes the listeners.
  const onSignal = (signal: NodeJS.Signals) => {
    signalled ??= signal as keyof typeof SIGNAL_EXIT;
    void receiver.stop();
  };
  for (const signal of Object.keys(SIGNAL_EXIT)) {
    events.on(signal, onSignal);
  }
  let end: ReceiverEnd;
  try {
    end = await receiver.done;
  } finally {
    timer.stop();
    for (const signal of Object.keys(SIGNAL_EXIT)) {
      events.off(signal, onSignal);
    }
  }
  switch (end.type) {
    case "saved":
      log("Checksum matched.");
      log(`Saved ${end.path}`);
      // The path is the requester's own: stdout's second line, as given, for a script to read.
      out(end.path);
      return EXIT.delivered;
    case "failed":
      log(failedMessage(end.reason, options.upgrade ?? upgradeHow(installKind())));
      return EXIT.failed;
    case "error":
      log(ERROR_MESSAGES[end.problem]);
      return EXIT.error;
    case "stopped":
      if (signalled) {
        return SIGNAL_EXIT[signalled];
      }
      if (timedOut) {
        log(timeoutMessage(confirmed));
        return EXIT.timeout;
      }
      return EXIT.error;
  }
}

/** A question means that someone connected, and an unanswered one may have held an offer. */
function timeoutMessage(confirmed: boolean | undefined): string {
  if (confirmed === undefined) {
    return "Nobody submitted a file in time.";
  }
  return confirmed
    ? "The sender didn't submit a file in time."
    : "No safety number was confirmed in time, so nothing was saved.";
}

function failedMessage(
  reason: Extract<ReceiverEnd, { type: "failed" }>["reason"],
  upgrade: string,
): string {
  switch (reason) {
    case "checksum":
      return "The checksum did not match, so the file was removed.";
    case "invalid":
      return "The sender sent data that isn't valid, so the file was removed.";
    case "mismatch":
      return "The sender's reply doesn't match this request: it holds a shared secret, not a file.";
    case "outdated":
      return `This CLI is older than the sender's; ${upgrade}.`;
    case "peer-outdated":
      return "The sender's page or CLI is older than this CLI; they should reload or upgrade it.";
  }
}

const ERROR_MESSAGES: Record<Extract<ReceiverEnd, { type: "error" }>["problem"], string> = {
  "old-server": OLD_SERVER,
  server: "The server didn't pair a sender with this request.",
  "bad-key": "The sender's key didn't work.",
  taken: TAKEN,
  differs:
    "The safety numbers differ, so nothing was saved. Run fidant request again for a new link.",
  check: "The sender turned on their own safety number check, which a request doesn't use.",
  lost: "The connection to the sender was lost, so no file was saved.",
  save: "The file couldn't be saved, so it was removed.",
};
