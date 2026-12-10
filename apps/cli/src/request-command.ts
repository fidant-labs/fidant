// The terminal side of `fidant request [<folder>]` (0106): makes a request link, prints it as
// stdout's first line, receives one file on it (receiver.ts) and prints the saved file's absolute
// path as stdout's second line, only once its checksum matched. With `fields` (0134) it receives one
// file per field, and prints a line for each: its label, a tab and its path. Status and progress go
// to stderr, every string from the sender, and every label, through printable(). --wait times only
// the wait for a sender to be accepted, never a transfer under way, nor the wait for its sender to
// come back after a drop, which stderr says with how long it lasts (0133). With `prompt` it asks on
// the terminal (check-prompt.ts) whether each connection's safety number matches (--check, 0126) and
// whether to save each offer's files (0132), and each question starts a full --wait window.
//
// With --group (0128) it collects files from many senders on the link (collector.ts): stdout gets
// one line per saved file, each submission's together, and stderr numbers the submissions at
// their accept. --wait then times the collecting, and a failed submission is reported but never decides the exit code.

import type { Field } from "@fidant/transfer/form";
import { MAX_SUBMISSIONS } from "@fidant/transfer/group-caps";
import { createRequest } from "@fidant/transfer/request";
import { askKey, type CheckPromptOptions } from "./check-prompt.ts";
import { collectRequest, type Report } from "./collector.ts";
import { EXIT, SIGNAL_EXIT } from "./exit-codes.ts";
import { type IdleTimer, idleTimer } from "./idle-timer.ts";
import { installKind, upgradeHow } from "./install.ts";
import { printable } from "./printable.ts";
import {
  GIVE_UP_MS,
  REQUEST_FORM,
  type ReceiverEnd,
  type ReceiverEvent,
  receiveRequest,
} from "./receiver.ts";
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

/** Shown with the sender's key fingerprint: at the question about the file, or else at the accept. */
const COMPARE = "Compare it with the one the sender's fidant submit or request page shows.";
const fingerprintLine = (fingerprint: string) => `Sender's key fingerprint: ${fingerprint}`;

/** Makes the request, saves one answer's files, or a group's, in `folder`; returns the exit code. */
export async function runRequest(options: {
  origin: string;
  signalingUrl: string;
  /** An existing, writable folder, as realpath gave it. */
  folder: string;
  /**
   * The file fields the requester composed, all valid (0134). Given, with one field too, every saved
   * file is shown with its label. Without them the form is REQUEST_FORM, and no label is shown.
   */
  fields?: readonly Field[];
  /** How long to wait for a sender to be accepted, or to collect from a group, validated by waitMilliseconds. */
  waitMs: number;
  /**
   * The terminal to answer on, and whether to ask about each safety number (`check`) and each file
   * (`file`). main.ts passes it only when stdin and stderr are terminals and the CLI runs in the
   * foreground, and never with `group`; without it, stdin is never touched.
   */
  prompt?: { keys: CheckPromptOptions["stdin"]; check: boolean; file: boolean };
  /** Collect files from many senders (0128). */
  group?: boolean;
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
  const { prompt } = options;
  const events = options.events ?? process;
  const { receive = receiveRequest } = options;
  const upgrade = options.upgrade ?? upgradeHow(installKind());
  const request = await (options.create ?? createRequest)(options.origin);
  // Holds only the request's public key, no secret (0071).
  out(request.url);

  const { fields = REQUEST_FORM } = options;
  const labels = options.fields?.map((field) => field.label);
  const several = fields.length > 1;
  const common = { request, folder: options.folder, fields, signalingUrl: options.signalingUrl };

  let waited = false;
  let signalled: keyof typeof SIGNAL_EXIT | undefined;
  let timedOut = false;
  /** Whether the last safety number was confirmed; undefined before the first question. */
  let confirmed: boolean | undefined;
  /** Whether it has asked about a file. */
  let offered = false;
  /** The last question's connection ended before an answer. */
  let unanswered = false;
  let timer: IdleTimer | undefined;
  /** Each new attempt, and each of a group's receivers, parks again; once is enough to say. */
  const waiting = (...lines: string[]) => {
    if (!waited) {
      waited = true;
      lines.forEach(log);
    }
  };
  /** Waits for `run` to end: `timeUp` is called when --wait runs out, and stop() on a signal. */
  const ended = async <T>(
    run: { done: Promise<T>; stop(): Promise<T> },
    timeUp: () => void,
  ): Promise<T> => {
    timer = idleTimer(options.waitMs, () => {
      timedOut = true;
      timeUp();
    });
    // A signal stops the run, which closes its sockets with 1000 and removes every unsaved file.
    // `on`, not `once`: a repeat while it winds down must not reach the default action, which would
    // kill the process and leave the partial file. The finally block removes the listeners.
    const onSignal = (signal: NodeJS.Signals) => {
      signalled ??= signal as keyof typeof SIGNAL_EXIT;
      void run.stop();
    };
    for (const signal of Object.keys(SIGNAL_EXIT)) {
      events.on(signal, onSignal);
    }
    try {
      return await run.done;
    } finally {
      timer.stop();
      for (const signal of Object.keys(SIGNAL_EXIT)) {
        events.off(signal, onSignal);
      }
    }
  };
  /**
   * The checked files: each path and label is the requester's own, so stdout gets it as given, for a
   * script to read. All in one go, so that no other submission's line comes between them.
   */
  const printSaved = (say: (line: string) => void, paths: string[]) => {
    say("Checksum matched.");
    for (const [i, path] of paths.entries()) {
      say(`Saved ${path}`);
      out(labels ? `${labels[i]}\t${path}` : path);
    }
  };

  if (options.group) {
    let submissions = 0;
    let serverSaid = false;
    const report = (): Report => {
      /** Set at the accept; before it, the sender has submitted nothing yet. */
      let submission = "";
      const say = (line: string) => log(submission + line);
      const print = reporter(say, labels);
      return {
        onEvent(event) {
          if (event.type === "waiting") {
            waiting(
              "Compare each submission's key fingerprint with the one its sender's fidant submit or request page shows.",
              "Send this link to the senders. Waiting for a sender…",
            );
          } else if (event.type === "sender-key") {
            submission = `Submission ${++submissions}: `;
          }
          print(event);
        },
        onEnd(end) {
          switch (end.type) {
            case "saved":
              printSaved(say, end.paths);
              break;
            case "failed":
              say(failedMessage(end.reason, upgrade, several));
              break;
            case "error":
              // Every submit page pairs once just to read the form and then lets go, which tells the
              // requester nothing. A server that refuses the link does so at every try: say it once.
              if (
                submission ||
                (end.problem !== "lost" && !(end.problem === "server" && serverSaid))
              ) {
                say((several ? GROUP_SEVERAL_ERROR_MESSAGES : GROUP_ERROR_MESSAGES)[end.problem]);
              }
              serverSaid ||= end.problem === "server";
              break;
            case "stopped":
              if (submission) {
                say(
                  several
                    ? "Stopped before all the files arrived, so they were removed."
                    : "Stopped before the whole file arrived, so it was removed.",
                );
              }
              break;
          }
        },
      };
    };
    const collector = collectRequest({ ...common, report, receive });
    const { saved, problem } = await ended(collector, collector.close);
    if (saved > 0) {
      // The collector counts submissions, and each one saved holds a file per field.
      const files = saved * fields.length;
      log(`Saved ${files} ${files === 1 ? "file" : "files"}.`);
    }
    if (signalled) {
      return SIGNAL_EXIT[signalled];
    }
    if (problem) {
      // Its receiver's end said why.
      return EXIT.error;
    }
    if (saved === 0) {
      // True with or without failed submissions before it.
      log("No file was saved in time.");
      return EXIT.timeout;
    }
    if (!timedOut) {
      const what = labels ? "submissions" : "files";
      log(`The link is full: it takes at most ${MAX_SUBMISSIONS} ${what}, and 512 MiB in all.`);
    }
    return EXIT.delivered;
  }

  /** Asks on the prompt's terminal, for a full --wait window. `unreadable`: what to say when it can't. */
  const askOn = async (
    keys: CheckPromptOptions["stdin"],
    shown: string,
    question: string,
    unreadable: string,
    signal: AbortSignal,
  ) => {
    timer?.update(true);
    const answer = await askKey(shown, question, signal, {
      stdin: keys,
      stderr: err,
      events,
      exit: (code) => process.exit(code),
      // Both stop the receiver at once, which aborts `signal`, so neither reads as `n`.
      onQuit() {
        signalled ??= "SIGINT";
        void receiver.stop();
      },
      onUnreadable() {
        log(unreadable);
        void receiver.stop();
      },
    });
    unanswered = !answer && signal.aborted;
    return answer;
  };
  const print = reporter(log, labels);
  const receiver = receive({
    ...common,
    onEvent: (event: ReceiverEvent) => {
      if (event.type === "waiting") {
        if (unanswered) {
          // Said here, not when the question closes: only a sender who left or whose connection
          // dropped brings the run back here, while Ctrl-C, a signal and --wait end it.
          unanswered = false;
          waited = false;
          log("The sender disconnected before you answered.");
        }
        waiting("Send this link to the sender. Waiting for a sender…");
      } else if (event.type === "sender-key") {
        // The accept: from here on the transfer is under way (0114 point 7).
        timer?.stop();
        if (prompt?.file) {
          // The question showed the fingerprint already.
          return;
        }
      }
      print(event);
      if (event.type === "sender-key") {
        log(COMPARE);
      }
    },
    ...(prompt?.check && {
      confirm: async (number: string, signal: AbortSignal) => {
        confirmed = false;
        confirmed = await askOn(
          prompt.keys,
          `Safety number: ${printable(number)}`,
          "Press y if the sender sees the same number, n if it differs.",
          "The terminal can't be read, so the safety number can't be confirmed.",
          signal,
        );
        return confirmed;
      },
    }),
    ...(prompt?.file && {
      ask: ({ fingerprint, size, from }, signal) => {
        offered = true;
        // "At most": the size is the bundle's, with its manifest (0132 point 3).
        const offer = `Offered: at most ${formatBytes(size)}${from && ` from ${printable(from)} (not verified)`}`;
        return askOn(
          prompt.keys,
          `${fingerprintLine(fingerprint)}\n${COMPARE}\n${offer}`,
          several
            ? "Press y to save the files, n to decline them."
            : "Press y to save the file, n to decline it.",
          several
            ? "The terminal can't be read, so nobody can accept the files. Use -y to save them without asking."
            : "The terminal can't be read, so nobody can accept the file. Use -y to save it without asking.",
          signal,
        );
      },
    }),
  });
  const end = await ended(receiver, () => void receiver.stop());
  switch (end.type) {
    case "saved":
      printSaved(log, end.paths);
      return EXIT.delivered;
    case "failed":
      log(failedMessage(end.reason, upgrade, several));
      return EXIT.failed;
    case "declined":
      log(
        `You declined the ${several ? "files" : "file"}, so nothing was saved. Run fidant request again for a new link.`,
      );
      return EXIT.declined;
    case "error":
      log((several ? SEVERAL_ERROR_MESSAGES : ERROR_MESSAGES)[end.problem]);
      return EXIT.error;
    case "stopped":
      if (signalled) {
        return SIGNAL_EXIT[signalled];
      }
      if (timedOut) {
        log(timeoutMessage(confirmed, offered));
        return EXIT.timeout;
      }
      return EXIT.error;
  }
}

/** A question means that someone connected, and an unanswered one may have held an offer. */
function timeoutMessage(confirmed: boolean | undefined, offered: boolean): string {
  if (offered) {
    return "No file was accepted in time, so nothing was saved.";
  }
  if (confirmed === undefined) {
    return "Nobody submitted a file in time.";
  }
  return confirmed
    ? "The sender didn't submit a file in time."
    : "No safety number was confirmed in time, so nothing was saved.";
}

/** Prints one submission's events through `log`, each file with its label if given; the run itself says `waiting`. */
function reporter(
  log: (line: string) => void,
  labels?: readonly string[],
): (event: ReceiverEvent) => void {
  const several = (labels?.length ?? 0) > 1;
  let shown = -1;
  let size = 0;
  let dropped = false;
  let relaySaid = false;
  return (event) => {
    switch (event.type) {
      case "sender-key":
        log(fingerprintLine(event.fingerprint));
        break;
      case "relay-wait":
        // After a drop the sender is the same one, and every new attempt may say it.
        if (!relaySaid) {
          log("Waiting for the sender to allow our relay…");
        }
        relaySaid = dropped;
        break;
      case "dropped":
        dropped = true;
        relaySaid = false;
        log(
          `The connection to the sender dropped. Trying to continue the ${several ? "files" : "file"} for ${GIVE_UP_MS / 60_000} minutes…`,
        );
        break;
      case "resumed":
        log(`Connected to the sender again. The ${several ? "files continue" : "file continues"}.`);
        break;
      case "offer":
        // After a drop the sender may offer other files, which starts over.
        shown = -1;
        size = event.size;
        for (const [i, file] of event.files.entries()) {
          if (labels) {
            log(`${labels[i]}: ${file.name} (${formatBytes(file.size)})`);
          } else {
            log(`File: ${file.name}`);
            log(`Size: ${formatBytes(file.size)}`);
          }
        }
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
  };
}

function failedMessage(
  reason: Extract<ReceiverEnd, { type: "failed" }>["reason"],
  upgrade: string,
  /** Whether the form has several fields. */
  several: boolean,
): string {
  const removed = several ? "the files were removed" : "the file was removed";
  switch (reason) {
    case "checksum":
      return `The checksum did not match, so ${removed}.`;
    case "invalid":
      return `The sender sent data that isn't valid, so ${removed}.`;
    case "mismatch":
      return several
        ? "The sender's reply doesn't match this request: it doesn't hold a file for each field."
        : "The sender's reply doesn't match this request: it holds a shared secret, not a file.";
    case "outdated":
      return `This CLI is older than the sender's; ${upgrade}.`;
    case "peer-outdated":
      return "The sender's page or CLI is older than this CLI; they should reload or upgrade it.";
    case "too-big":
      return "The sender offered more than 32 MiB, so the CLI declined it.";
    case "too-slow":
      return `The sender took too long, so the CLI stopped waiting for its ${several ? "files" : "file"}.`;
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
  name: "The file couldn't be saved under its name: the folder doesn't take that name, or has 100 files with it.",
};

/** The same for a form of several fields, whose files are saved only together (0134 point 4). */
const SEVERAL_ERROR_MESSAGES: typeof ERROR_MESSAGES = {
  ...ERROR_MESSAGES,
  save: "The files couldn't be saved, so they were removed.",
  name: "A file couldn't be saved under its name, so none was: the folder doesn't take that name, or has 100 files with it.",
};

/** The same for one submission of a group, whose link goes on, or stops for good with `save`. */
const GROUP_ERROR_MESSAGES: typeof ERROR_MESSAGES = {
  ...ERROR_MESSAGES,
  taken: "Another sender's key arrived, so the file was removed.",
  save: "The folder or disk can't take the file, so it was removed and the link takes no new submission.",
};

const GROUP_SEVERAL_ERROR_MESSAGES: typeof ERROR_MESSAGES = {
  ...SEVERAL_ERROR_MESSAGES,
  taken: "Another sender's key arrived, so the files were removed.",
  save: "The folder or disk can't take the files, so they were removed and the link takes no new submission.",
};
