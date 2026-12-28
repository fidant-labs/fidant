// The terminal side of `fidant receive [<folder>]` (0146): receives what one send link offers
// (receiver.ts), saves the files and prints each one's absolute path on stdout, and shows or saves a
// secret, only once the checksum matched. Status and progress go to stderr, every string from the
// sender through printable(). It prints neither the link nor any part of it, and of a secret neither
// the name nor the size. With `prompt` it asks on the terminal (terminal-run.ts) about the safety
// number, when the sender turned it on, and whether to take the offer. --wait times the run until the
// accept, and each question starts a full window.

import type { CheckPromptOptions } from "./check-prompt.ts";
import { EXIT, SIGNAL_EXIT } from "./exit-codes.ts";
import { installKind, upgradeHow } from "./install.ts";
import { printable, saveReason } from "./printable.ts";
import { type ReceiverEnd, receiveLink } from "./receiver.ts";
import { deliver, LINK_PROBLEMS, reporter } from "./request-command.ts";
import type { SendIO } from "./send-command.ts";
import type { SendLink } from "./send-link.ts";
import { formatBytes, serverLines } from "./send-words.ts";
import type { SignalingServer } from "./signaling.ts";
import { terminalRun } from "./terminal-run.ts";

const processIO: SendIO = {
  out: (line) => console.log(line),
  err: process.stderr,
};

/** Receives from one send link; returns the exit code. */
export async function runReceive(options: {
  link: SendLink;
  signalingUrl: string;
  relayUrls: SignalingServer["relayUrls"];
  /** An existing, writable folder, as realpath gave it. */
  folder: string;
  /** Show a secret on stdout instead of saving it: for a terminal there, with no folder named. */
  showSecret: boolean;
  /** How long to wait for the accept, validated by waitMilliseconds. */
  waitMs: number;
  /** --max-size: the most bytes the files may have together, without the secrets (0219). */
  maxSize?: number;
  /**
   * The terminal to answer on, and whether to ask about the offer (`offer`). main.ts passes it only
   * when stdin and stderr are terminals and the CLI runs in the foreground; without it, stdin is
   * never touched, and a sender with the safety number on ends the run.
   */
  prompt?: { keys: CheckPromptOptions["stdin"]; offer: boolean };
  /** How to upgrade this CLI (install.ts's upgradeHow); by default for how this copy was installed. */
  upgrade?: string;
  /** For tests: stdout and stderr, and the receiver. */
  io?: SendIO;
  receive?: typeof receiveLink;
  /** For tests: where SIGHUP, SIGINT and SIGTERM arrive, and crashes at a question; `process` by default. */
  events?: Pick<NodeJS.Process, "on" | "off">;
}): Promise<number> {
  const { out, err } = options.io ?? processIO;
  const log = (line: string) => err.write(`${printable(line)}\n`);
  const { prompt } = options;
  const { state, stopWait, ended, askOn, askNumber } = terminalRun({
    waitMs: options.waitMs,
    err,
    events: options.events ?? process,
  });
  /** The last question, for what to say when --wait runs out. */
  let asked: "number" | "offer" | undefined;
  /** The person pressed n at the number: the run ends only once the sender has been told (receiveFile). */
  let differs = false;
  const print = reporter(log, { thing: "transfer" });
  const server = serverLines(log);
  log("Connecting to the sender…");
  const receiver = (options.receive ?? receiveLink)({
    link: options.link,
    folder: options.folder,
    showSecret: options.showSecret,
    signalingUrl: options.signalingUrl,
    relayUrls: options.relayUrls,
    ...(options.maxSize !== undefined && { maxSize: options.maxSize }),
    onEvent(event) {
      if (event.type === "waiting" && state.unanswered) {
        // As in runRequest: only a connection that dropped brings the run back here.
        state.unanswered = false;
        log("The connection to the sender dropped before you answered. Connecting again…");
      } else if (event.type === "accepted") {
        stopWait();
      } else if (event.type === "server-connecting" || event.type === "server-lost") {
        server.waiting();
      } else if (event.type === "server-back") {
        server.back();
      } else if (event.type === "server-done") {
        server.done();
      }
      print(event);
    },
    ...(prompt && {
      confirm: async (number: string, signal: AbortSignal) => {
        asked = "number";
        const same = await askNumber(prompt.keys, number, signal);
        if (same) {
          asked = undefined;
        } else if (!signal.aborted) {
          differs = true;
        }
        return same;
      },
    }),
    ...(prompt?.offer && {
      ask: ({ size, from }, signal) => {
        asked = "offer";
        return askOn(
          prompt.keys,
          // "At most": the size is the bundle's, with its manifest (0132 point 3). What it holds is
          // known only after the accept.
          `Offered: at most ${formatBytes(size)}${from && ` from ${printable(from)} (not verified)`}`,
          "Press y to receive it, n to decline it.",
          "The terminal can't be read, so nobody can accept the offer. Use -y to receive it without asking.",
          signal,
        );
      },
    }),
  });
  const end = await ended(receiver, () => void receiver.stop());
  switch (end.type) {
    case "saved":
      deliver(end, {
        out,
        say: log,
        // The link is used up.
        again: "ask the sender for a new link and run fidant receive with a folder",
      });
      return EXIT.delivered;
    case "failed":
      log(failedMessage(end.reason, options.upgrade ?? upgradeHow(installKind())));
      return EXIT.failed;
    case "declined":
      log("You declined the offer, so nothing was received.");
      return EXIT.declined;
    case "error":
      log(
        errorMessages[end.problem] + saveReason(end, "run fidant receive again with the same link"),
      );
      return EXIT.error;
    // Only a group link's receiver ends as `repeated`.
    case "repeated":
    case "stopped":
      if (state.signalled) {
        return SIGNAL_EXIT[state.signalled];
      }
      if (differs) {
        // --wait ran out between the n and the end of telling the sender.
        log(errorMessages.differs);
        return EXIT.error;
      }
      if (state.timedOut) {
        log(
          {
            number: "No safety number was confirmed in time, so nothing was received.",
            offer: "The offer wasn't accepted in time, so nothing was received.",
            none: "The transfer didn't start in time, so nothing was received.",
          }[asked ?? "none"],
        );
        return EXIT.timeout;
      }
      return EXIT.error;
  }
}

function failedMessage(
  reason: Extract<ReceiverEnd, { type: "failed" }>["reason"],
  upgrade: string,
): string {
  switch (reason) {
    case "checksum":
      return "The checksum did not match, so nothing was kept. To start over, run fidant receive again with the same link, or ask the sender for a new one if it no longer works.";
    case "outdated":
      return `This CLI is older than the sender's page or CLI; ${upgrade}.`;
    case "peer-outdated":
      return "The sender's page or CLI is older than this CLI; they should reload or upgrade it.";
    case "too-big":
      return "The sender offered more than --max-size, so the CLI declined it.";
    // The last two end only a request's run, which has a form or a group.
    case "invalid":
    case "mismatch":
    case "too-slow":
      return "The sender sent data that isn't valid, so nothing was kept. To start over, run fidant receive again with the same link, or ask the sender for a new one if it no longer works.";
  }
}

const NOT_PAIRED = "The server didn't connect you to the sender. Try again in a moment.";

const errorMessages: Record<Extract<ReceiverEnd, { type: "error" }>["problem"], string> = {
  ...LINK_PROBLEMS,
  server: NOT_PAIRED,
  "old-server": NOT_PAIRED,
  // Only a request's run takes a sender's key.
  "bad-key": NOT_PAIRED,
  taken: NOT_PAIRED,
  differs:
    "You or the sender said that the safety numbers differ, so nothing was received. Someone may be in between. To compare a new number, run fidant receive again with the same link, or ask the sender for a new one if it no longer works.",
  check:
    "The sender turned on a safety number, and this run has no terminal to confirm it on, so nothing was received. Run fidant receive in a terminal and paste the link at the prompt.",
  lost: "The connection to the sender was lost, so nothing was kept. To start over, run fidant receive again with the same link. If that doesn't help, ask the sender to go back to Fidant.",
  save: "What the sender sent couldn't be saved, so all of it was removed.",
  name: "A file couldn't be saved under its name, so nothing was kept: the folder doesn't take that name, or has 100 files with it.",
};
