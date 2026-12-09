// The terminal side of `fidant request [<folder>]` (0106): makes a request link, prints it as
// stdout's first line, receives one file on it (receiver.ts) and prints the saved file's absolute
// path as stdout's second line, only once its checksum matched. Status and progress go to stderr,
// every string from the sender through printable(). --wait times only the wait for a sender to
// be accepted, never a transfer under way.
//
// With --group (0128) it collects files from many senders on the link (collector.ts): stdout gets
// one path per saved file, and stderr numbers the submissions at their accept. --wait then times
// the collecting, and a failed submission is reported but never decides the exit code.

import { MAX_SUBMISSIONS } from "@fidant/transfer/group-caps";
import { createRequest } from "@fidant/transfer/request";
import { collectRequest, type Report } from "./collector.ts";
import { EXIT, SIGNAL_EXIT } from "./exit-codes.ts";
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

/** Makes the request, saves one file, or a group's files, in `folder`; returns the exit code. */
export async function runRequest(options: {
  origin: string;
  signalingUrl: string;
  /** An existing, writable folder, as realpath gave it. */
  folder: string;
  /** How long to wait for a sender to be accepted, or to collect from a group, validated by waitMilliseconds. */
  waitMs: number;
  /** Collect files from many senders (0128). */
  group?: boolean;
  /** How to upgrade this CLI (install.ts's upgradeHow); by default for how this copy was installed. */
  upgrade?: string;
  /** For tests: stdout and stderr, the request and the receiver. */
  io?: SendIO;
  create?: typeof createRequest;
  receive?: typeof receiveRequest;
  /** For tests: where SIGHUP, SIGINT and SIGTERM arrive; `process` by default. */
  events?: Pick<NodeJS.Process, "on" | "off">;
}): Promise<number> {
  const { out, err } = options.io ?? processIO;
  const log = (line: string) => err.write(`${printable(line)}\n`);
  const events = options.events ?? process;
  const { receive = receiveRequest } = options;
  const upgrade = options.upgrade ?? upgradeHow(installKind());
  const request = await (options.create ?? createRequest)(options.origin);
  // Holds only the request's public key, no secret (0071).
  out(request.url);

  const common = { request, folder: options.folder, signalingUrl: options.signalingUrl };

  let waited = false;
  let signalled: keyof typeof SIGNAL_EXIT | undefined;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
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
    timer = setTimeout(() => {
      timedOut = true;
      timeUp();
    }, options.waitMs);
    // A signal stops the run, which closes its sockets with 1000 and removes a partial file.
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
      clearTimeout(timer);
      for (const signal of Object.keys(SIGNAL_EXIT)) {
        events.off(signal, onSignal);
      }
    }
  };
  /** A checked file: the path is the requester's own, so stdout gets it as given, for a script to read. */
  const printSaved = (say: (line: string) => void, path: string) => {
    say("Checksum matched.");
    say(`Saved ${path}`);
    out(path);
  };

  if (options.group) {
    let submissions = 0;
    let serverSaid = false;
    const report = (): Report => {
      /** Set at the accept; before it, the sender has submitted nothing yet. */
      let submission = "";
      const say = (line: string) => log(submission + line);
      const print = reporter(say);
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
              printSaved(say, end.path);
              break;
            case "failed":
              say(failedMessage(end.reason, upgrade));
              break;
            case "error":
              // Every submit page pairs once just to read the form and then lets go, which tells the
              // requester nothing. A server that refuses the link does so at every try: say it once.
              if (
                submission ||
                (end.problem !== "lost" && !(end.problem === "server" && serverSaid))
              ) {
                say(GROUP_ERROR_MESSAGES[end.problem]);
              }
              serverSaid ||= end.problem === "server";
              break;
            case "stopped":
              if (submission) {
                say("Stopped before the whole file arrived, so it was removed.");
              }
              break;
          }
        },
      };
    };
    const collector = collectRequest({ ...common, report, receive });
    const { saved, problem } = await ended(collector, collector.close);
    if (saved > 0) {
      log(`Saved ${saved} ${saved === 1 ? "file" : "files"}.`);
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
      log(`The link is full: it takes at most ${MAX_SUBMISSIONS} files, and 512 MiB in all.`);
    }
    return EXIT.delivered;
  }

  const print = reporter(log);
  const receiver = receive({
    ...common,
    onEvent: (event: ReceiverEvent) => {
      if (event.type === "waiting") {
        waiting("Send this link to the sender. Waiting for a sender…");
      } else if (event.type === "sender-key") {
        // The accept: from here on the transfer is under way (0114 point 7).
        clearTimeout(timer);
      }
      print(event);
      if (event.type === "sender-key") {
        log("Compare it with the one the sender's fidant submit or request page shows.");
      }
    },
  });
  const end = await ended(receiver, () => void receiver.stop());
  switch (end.type) {
    case "saved":
      printSaved(log, end.path);
      return EXIT.delivered;
    case "failed":
      log(failedMessage(end.reason, upgrade));
      return EXIT.failed;
    case "error":
      log(ERROR_MESSAGES[end.problem]);
      return EXIT.error;
    case "stopped":
      if (signalled) {
        return SIGNAL_EXIT[signalled];
      }
      if (timedOut) {
        log("Nobody submitted a file in time.");
        return EXIT.timeout;
      }
      return EXIT.error;
  }
}

/** Prints one submission's events through `log`; the run itself says `waiting`. */
function reporter(log: (line: string) => void): (event: ReceiverEvent) => void {
  let shown = -1;
  let size = 0;
  return (event) => {
    switch (event.type) {
      case "sender-key":
        log(`Sender's key fingerprint: ${event.fingerprint}`);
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
  };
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
    case "too-big":
      return "The sender offered more than 32 MiB, so the CLI declined it.";
    case "too-slow":
      return "The sender took too long, so the CLI stopped waiting for its file.";
  }
}

const ERROR_MESSAGES: Record<Extract<ReceiverEnd, { type: "error" }>["problem"], string> = {
  "old-server": OLD_SERVER,
  server: "The server didn't pair a sender with this request.",
  "bad-key": "The sender's key didn't work.",
  taken: TAKEN,
  check: "The sender turned the safety number on, which a request doesn't have.",
  lost: "The connection to the sender was lost, so the file was removed.",
  save: "The file couldn't be saved, so it was removed.",
  name: "The file couldn't be saved under its name: the folder doesn't take that name, or has 100 files with it.",
};

/** The same for one submission of a group, whose link goes on, or stops for good with `save`. */
const GROUP_ERROR_MESSAGES: typeof ERROR_MESSAGES = {
  ...ERROR_MESSAGES,
  taken: "Another sender's key arrived, so the file was removed.",
  save: "The folder or disk can't take the file, so it was removed and the link takes no new submission.",
};
