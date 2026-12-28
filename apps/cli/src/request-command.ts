// The terminal side of `fidant request [<folder>]` (0106): makes a request link, prints it as
// stdout's first line, receives one file on it (receiver.ts) and prints the saved file's absolute
// path as stdout's second line, only once its checksum matched. With `fields` (0134) it receives one
// file per field, and prints a line for each: its label, a tab and its path. With `secret` (0143) it
// asks for a secret text, saves it the same way or, without a folder, prints it on stdout in place
// of the path, and never says its size or the name its sender gave it. Status and progress go
// to stderr, every string from the sender, and every label, through printable(). --wait times only
// the wait for a sender to be accepted, never a transfer under way, nor the wait for its sender to
// come back after a drop, which stderr says with how long it lasts (0133). With `prompt` it asks on
// the terminal (terminal-run.ts) whether each connection's safety number matches (--check, 0126) and
// whether to save each offer's files (0132), and each question starts a full --wait window.
//
// With --group (0128) it collects files from many senders on the link (collector.ts): stdout gets
// one line per saved file, each submission's together, or each secret it shows, and stderr numbers the submissions at
// their accept. --wait then times the collecting, and a failed submission is reported but never decides the exit code.

import type { Field } from "@fidant/transfer/form";
import { MAX_SUBMISSIONS } from "@fidant/transfer/group-caps";
import { createRequest, SENDER_FINGERPRINT_LABEL } from "@fidant/transfer/request";
import { TEXT_NAME } from "@fidant/transfer/text-secret";
import type { CheckPromptOptions } from "./check-prompt.ts";
import { collectRequest, type Report } from "./collector.ts";
import { EXIT, SIGNAL_EXIT } from "./exit-codes.ts";
import { installKind, upgradeHow } from "./install.ts";
import { writeLink } from "./link-output.ts";
import { errorReason, printable, showable } from "./printable.ts";
import {
  GIVE_UP_MS,
  REQUEST_FORM,
  type ReceiverEnd,
  type ReceiverEvent,
  receiveRequest,
  SECRET_FORM,
} from "./receiver.ts";
import type { SendIO } from "./send-command.ts";
import { formatBytes, secretNames, serverLines } from "./send-words.ts";
import type { SignalingServer } from "./signaling.ts";
import { terminalRun } from "./terminal-run.ts";

const processIO: SendIO = {
  out: (line) => console.log(line),
  link: writeLink,
  err: process.stderr,
};

const NEW_LINK = "run fidant request again for a new link";

/** Why a save failed, as text to follow what it cost, and for a full disk what to do before `again`. */
export function saveReason(end: { problem: string; cause?: unknown }, again: string): string {
  if (end.problem !== "save" || end.cause === undefined) {
    return "";
  }
  const { code } = end.cause as NodeJS.ErrnoException;
  const full = code === "ENOSPC" || code === "EDQUOT";
  return ` The reason: ${errorReason(end.cause)}.${full ? ` Free some space or name a folder on another disk, and ${again}.` : ""}`;
}

/** What the CLI prints when another sender's key comes after the first one's (0106). */
export const TAKEN =
  "Another sender connected to this request; run fidant request again for a new link.";

/** What the CLI prints for a server from before 0074, which can't hold a request (0084 point 8). */
export const OLD_SERVER = "The server can't hold requests yet.";

/** Shown with the sender's key fingerprint: at the question about the file, or else at the accept. */
const COMPARE = "Compare it with the one the sender's fidant submit or request page shows.";
const fingerprintLine = (fingerprint: string) => `${SENDER_FINGERPRINT_LABEL} ${fingerprint}`;

type Thing = "file" | "files" | "secret";

/** What the run asks for, and what it does with it, in the words its messages use. */
type Words = {
  thing: Thing;
  /** What a `too-big` offer was over. */
  cap: string;
  verb: "save" | "show";
  done: "saved" | "shown";
  /** The thing in a question: "it" or "them". */
  it: string;
  /** What an end after the accept did to the thing, after "so": by name, and where it is already named. */
  gone: string;
  removed: string;
};

/** Makes the request, saves or shows one answer, or a group's answers; returns the exit code. */
export async function runRequest(options: {
  origin: string;
  signalingUrl: string;
  relayUrls: SignalingServer["relayUrls"];
  /** An existing, writable folder, as realpath gave it, or undefined to show the secret on stdout. */
  folder: string | undefined;
  /** Ask for a secret instead of files (0143). main.ts never gives `fields` with it, and always gives files a folder. */
  secret?: boolean;
  /**
   * The file fields the requester composed, all valid (0134). Given, with one field too, every saved
   * file is shown with its label. Without them the form is REQUEST_FORM, and no label is shown.
   */
  fields?: readonly Field[];
  /** The requester's name, checked by main.ts; "" or left out for none. Every sender's FORM carries it, a group's too (0145). */
  from?: string;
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
  /** --max-size: the most bytes one submission's files may have together (0136). Never with `secret`; with `group` at most MAX_GROUP_FILES_BYTES (0222). */
  maxSize?: number;
  /** --stop-after: the most submissions a group link takes (0222). Only with `group`; MAX_SUBMISSIONS when left out. */
  stopAfter?: number;
  /** How to upgrade this CLI (install.ts's upgradeHow); by default for how this copy was installed. */
  upgrade?: string;
  /** For tests: stdout and stderr, the request and the receiver. */
  io?: SendIO;
  create?: typeof createRequest;
  receive?: typeof receiveRequest;
  /** For tests: where SIGHUP, SIGINT and SIGTERM arrive, and crashes at a question; `process` by default. */
  events?: Pick<NodeJS.Process, "on" | "off">;
}): Promise<number> {
  const { out, link = out, err } = options.io ?? processIO;
  const log = (line: string) => err.write(`${printable(line)}\n`);
  const { prompt, secret = false } = options;
  const { state, stopWait, ended, askOn, askNumber } = terminalRun({
    waitMs: options.waitMs,
    err,
    events: options.events ?? process,
  });
  const { receive = receiveRequest } = options;
  const upgrade = options.upgrade ?? upgradeHow(installKind());
  const request = await (options.create ?? createRequest)(options.origin);
  // Holds only the request's public key, no secret (0071).
  try {
    link(request.url);
  } catch (error) {
    log(`Could not start: ${errorReason(error)}`);
    return EXIT.error;
  }

  const { fields = secret ? SECRET_FORM : REQUEST_FORM } = options;
  const labels = options.fields?.map((field) => field.label);
  const several = fields.length > 1;
  const thing = secret ? "secret" : several ? "files" : "file";
  const removed = several ? "they were removed" : "it was removed";
  const words: Words = {
    thing,
    // Only a group and --max-size have a cap, and with both --max-size is the lower one (0222).
    cap: secret
      ? "a secret can hold"
      : options.group && options.maxSize === undefined
        ? "32 MiB"
        : "--max-size",
    it: several ? "them" : "it",
    ...(options.folder === undefined
      ? { verb: "show", done: "shown", gone: "nothing was shown", removed: "nothing was shown" }
      : {
          verb: "save",
          done: "saved",
          gone: `the ${thing} ${several ? "were" : "was"} removed`,
          removed,
        }),
  };
  const common = {
    request,
    folder: options.folder,
    fields,
    signalingUrl: options.signalingUrl,
    relayUrls: options.relayUrls,
    ...(options.from && { from: options.from }),
    ...(options.maxSize !== undefined && { maxSize: options.maxSize }),
  };

  const server = serverLines(log);
  const onServer = (event: ReceiverEvent, receiver?: object) => {
    switch (event.type) {
      case "server-connecting":
        server.waiting(receiver);
        break;
      case "server-lost":
        server.lost(receiver);
        break;
      case "server-back":
        server.back(receiver);
        break;
      case "server-done":
        server.done(receiver);
        break;
    }
  };
  let waited = false;
  /** Whether the last safety number was confirmed; undefined before the first question. */
  let confirmed: boolean | undefined;
  /** Whether it has asked about a file. */
  let offered = false;
  /** Each new attempt, and each of a group's receivers, parks again; once is enough to say. */
  const waiting = (...lines: string[]) => {
    if (!waited) {
      waited = true;
      lines.forEach(log);
    }
  };
  const deliverTo = (say: (line: string) => void, end: Extract<ReceiverEnd, { type: "saved" }>) =>
    deliver(end, { out, say, labels, again: "run fidant request again with a folder" });

  if (options.group) {
    let submissions = 0;
    let serverSaid = false;
    const report = (): Report => {
      /** Set at the accept; before it, the sender has submitted nothing yet. */
      let submission = "";
      const say = (line: string) => log(submission + line);
      const print = reporter(say, words, labels);
      const receiver = {};
      return {
        onEvent(event) {
          onServer(event, receiver);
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
              deliverTo(say, end);
              break;
            case "repeated":
              say(
                `The same submission came again from the same sender, who hadn't heard that it arrived. It was ${words.done} already, so it isn't ${words.done} again.`,
              );
              break;
            case "failed":
              say(failedMessage(end.reason, upgrade, words));
              break;
            case "error":
              // Every submit page pairs once just to read the form and then lets go, which tells the
              // requester nothing. A server that refuses the link does so at every try: say it once.
              if (
                submission ||
                (end.problem !== "lost" && !(end.problem === "server" && serverSaid))
              ) {
                say(groupErrorMessages(words)[end.problem] + saveReason(end, NEW_LINK));
              }
              serverSaid ||= end.problem === "server";
              break;
            case "stopped":
              if (submission) {
                say(
                  `Stopped before ${several ? "all the files" : `the whole ${thing}`} arrived, so ${words.removed}.`,
                );
              }
              break;
          }
        },
      };
    };
    const { stopAfter = MAX_SUBMISSIONS } = options;
    const collector = collectRequest({ ...common, max: stopAfter, report, receive });
    const { saved, problem } = await ended(collector, collector.close);
    if (saved > 0) {
      // The collector counts submissions, and each one saved holds a file per field.
      const count = saved * fields.length;
      const kind = secret ? "secret" : "file";
      log(
        `${words.verb === "show" ? "Showed" : "Saved"} ${count} ${count === 1 ? kind : `${kind}s`}.`,
      );
    }
    if (state.signalled) {
      return SIGNAL_EXIT[state.signalled];
    }
    if (problem) {
      // Its receiver's end said why.
      return EXIT.error;
    }
    if (saved === 0) {
      // True with or without failed submissions before it.
      log(`No ${secret ? "secret" : "file"} was ${words.done} in time.`);
      return EXIT.timeout;
    }
    if (!state.timedOut) {
      const unit = secret ? "secret" : labels ? "submission" : "file";
      // Secrets never come near the 512 MiB.
      log(
        `The link is full: it takes at most ${stopAfter} ${unit}${stopAfter === 1 ? "" : "s"}${secret ? "" : ", and 512 MiB in all"}.`,
      );
    }
    return EXIT.delivered;
  }

  const print = reporter(log, words, labels);
  const receiver = receive({
    ...common,
    onEvent: (event: ReceiverEvent) => {
      onServer(event);
      if (event.type === "waiting") {
        if (state.unanswered) {
          // Said here, not when the question closes: only a sender who left or whose connection
          // dropped brings the run back here, while Ctrl-C, a signal and --wait end it.
          state.unanswered = false;
          waited = false;
          log("The sender disconnected before you answered.");
        }
        waiting("Send this link to the sender. Waiting for a sender…");
      } else if (event.type === "sender-key") {
        // The accept: from here on the transfer is under way (0114 point 7).
        stopWait();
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
        confirmed = await askNumber(prompt.keys, number, signal);
        return confirmed;
      },
    }),
    ...(prompt?.file && {
      ask: ({ fingerprint, size, from }, signal) => {
        offered = true;
        // "At most": the size is the bundle's, with its manifest (0132 point 3). It would tell a
        // secret's length (0143 point 7).
        const offer = `Offered: ${secret ? "an answer" : `at most ${formatBytes(size)}`}${from && ` from ${printable(from)} (not verified)`}`;
        return askOn(
          prompt.keys,
          `${fingerprintLine(fingerprint)}\n${COMPARE}\n${offer}`,
          `Press y to ${words.verb} the ${thing}, n to decline ${words.it}.`,
          `The terminal can't be read, so nobody can accept the ${thing}. Use -y to ${words.verb} ${words.it} without asking.`,
          signal,
        );
      },
    }),
  });
  const end = await ended(receiver, () => void receiver.stop());
  switch (end.type) {
    case "saved":
      deliverTo(log, end);
      return EXIT.delivered;
    case "failed":
      log(failedMessage(end.reason, upgrade, words));
      return EXIT.failed;
    case "declined":
      log(
        `You declined the ${thing}, so nothing was ${words.done}. Run fidant request again for a new link.`,
      );
      return EXIT.declined;
    case "error":
      log(errorMessages(words)[end.problem] + saveReason(end, NEW_LINK));
      return EXIT.error;
    // Only a group link's receiver ends as `repeated`.
    case "repeated":
    case "stopped":
      if (state.signalled) {
        return SIGNAL_EXIT[state.signalled];
      }
      if (state.timedOut) {
        log(timeoutMessage(confirmed, offered, words));
        return EXIT.timeout;
      }
      return EXIT.error;
  }
}

/**
 * Delivers one checked answer. Each path and label is this machine's own, so stdout gets it as
 * given, for a script to read. All in one go, so that no other submission's line comes between
 * them. A secret to show goes to stdout alone, since stderr may be a log, and several each under
 * their number. `again`: how to get a
 * secret saved that can't be shown exactly.
 */
export function deliver(
  end: Extract<ReceiverEnd, { type: "saved" }>,
  {
    out,
    say,
    labels,
    again,
  }: {
    out: SendIO["out"];
    say: (line: string) => void;
    labels?: readonly string[] | undefined;
    again: string;
  },
): void {
  say("Checksum matched.");
  if ("paths" in end) {
    for (const [i, path] of end.paths.entries()) {
      say(`Saved ${path}`);
      out(labels ? `${labels[i]}\t${path}` : path);
    }
  }
  if (!("secrets" in end)) {
    return;
  }
  const names = secretNames(end.secrets.length);
  for (const [i, secret] of end.secrets.entries()) {
    const { text, exact } = showable(secret);
    out(names.length > 1 ? `${names[i]}:\n${text}` : text);
    if (!exact) {
      const name = names.length > 1 ? names[i] : "the secret";
      say(`Some characters of ${name} can't be shown. To save it exactly, ${again}.`);
    }
  }
}

/** A question means that someone connected, and an unanswered one may have held an offer. */
function timeoutMessage(
  confirmed: boolean | undefined,
  offered: boolean,
  { thing, done }: Words,
): string {
  const one = thing === "secret" ? "secret" : "file";
  if (offered) {
    return `No ${one} was accepted in time, so nothing was ${done}.`;
  }
  if (confirmed === undefined) {
    return `Nobody submitted a ${one} in time.`;
  }
  return confirmed
    ? `The sender didn't submit a ${one} in time.`
    : `No safety number was confirmed in time, so nothing was ${done}.`;
}

/**
 * Prints one submission's events through `log`, each file with its label if given; the run itself says
 * `waiting`. Of a secret it says neither the size nor the sender's name for it (0143 point 6). `thing`
 * is "transfer" for fidant receive, which learns what comes only from the offer (0146).
 */
export function reporter(
  log: (line: string) => void,
  { thing }: { thing: Thing | "transfer" },
  labels?: readonly string[],
): (event: ReceiverEvent) => void {
  let shown = -1;
  let size = 0;
  let dropped = false;
  const said = new Set<string>();
  /** After a drop the sender is the same one, and every new attempt may wait for the relay. */
  const oncePerDrop = (line: string) => {
    if (!said.has(line)) {
      log(line);
    }
    if (dropped) {
      said.add(line);
    }
  };
  return (event) => {
    switch (event.type) {
      case "sender-key":
        log(fingerprintLine(event.fingerprint));
        break;
      case "relay-wait":
        oncePerDrop("Waiting for the sender to allow our relay…");
        oncePerDrop("The sender's page or CLI must be open, and they must answer there.");
        break;
      case "relay-wait-long":
        oncePerDrop("No answer yet. Contact the sender and ask them to check their page or CLI.");
        break;
      case "dropped":
        dropped = true;
        said.clear();
        log(
          `The connection to the sender dropped. Trying to continue the ${thing} for ${GIVE_UP_MS / 60_000} minutes…`,
        );
        break;
      case "resumed":
        log(
          `Connected to the sender again. The ${thing} ${thing === "files" ? "continue" : "continues"}.`,
        );
        break;
      case "offer":
        // After a drop the sender may offer other files, which starts over.
        shown = -1;
        size = event.size;
        for (const [i, file] of thing === "secret" ? [] : event.files.entries()) {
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
        if (event.unmarked) {
          log(
            thing === "transfer"
              ? "macOS's quarantine mark couldn't be set on everything that was saved, so macOS won't check it all when you first open it."
              : event.files.length > 1
                ? "macOS's quarantine mark couldn't be set on every file, so macOS won't check them all when you first open them."
                : "macOS's quarantine mark couldn't be set on this file, so macOS won't check it when you first open it.",
          );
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
  { thing, gone, cap }: Words,
): string {
  switch (reason) {
    case "checksum":
      return `The checksum did not match, so ${gone}.`;
    case "invalid":
      return `The sender sent data that isn't valid, so ${gone}.`;
    case "mismatch":
      return `The sender's reply doesn't match this request: it ${
        {
          file: "holds a shared secret, not a file",
          files: "doesn't hold a file for each field",
          secret: "holds a file, not a secret",
        }[thing]
      }.`;
    case "outdated":
      return `This CLI is older than the sender's; ${upgrade}.`;
    case "peer-outdated":
      return "The sender's page or CLI is older than this CLI; they should reload or upgrade it.";
    case "too-big":
      return `The sender offered more than ${cap}, so the CLI declined it.`;
    case "too-slow":
      return `The sender took too long, so the CLI stopped waiting for its ${thing}.`;
  }
}

const GO_BACK =
  "Ask the sender to go back to Fidant, then run fidant receive again. A phone can pause it while they use another app. If that doesn't help, ask for a new link.";

/** The problems that end only a run on a send link (fidant receive, 0146). */
export const LINK_PROBLEMS = {
  unknown: `This link isn't active: it works only while the sender stays connected. ${GO_BACK}`,
  used: "This link has already been used. Ask the sender for a new link.",
  busy: "This link is busy: it is open somewhere else, or was opened too often in a short time.",
  connect:
    "Couldn't connect to the sender. If they are on a phone, ask them to go back to Fidant, then run fidant receive again. The phone may have paused it.",
  left: `The sender is no longer connected. ${GO_BACK}`,
  "no-number":
    "An earlier connection on this link had a safety number and this one didn't, so nothing was received. Someone may be in between. Ask the sender for a new link.",
};

const errorMessages = ({
  thing,
  done,
  removed,
}: Words): Record<Extract<ReceiverEnd, { type: "error" }>["problem"], string> => ({
  "old-server": OLD_SERVER,
  server: "The server didn't pair a sender with this request.",
  "bad-key": "The sender's key didn't work.",
  taken: TAKEN,
  differs: `The safety numbers differ, so nothing was ${done}. Run fidant request again for a new link.`,
  check: "The sender turned on their own safety number check, which a request doesn't use.",
  lost: `The connection to the sender was lost, so no ${thing === "secret" ? "secret" : "file"} was ${done}.`,
  save: `The ${thing} couldn't be saved, so ${removed}.`,
  name: `${
    {
      file: "The file couldn't be saved under its name",
      // They are saved only together (0134 point 4).
      files: "A file couldn't be saved under its name, so none was",
      secret: `The secret couldn't be saved as ${TEXT_NAME}`,
    }[thing]
  }: the folder doesn't take that name, or has 100 files with it.`,
  ...LINK_PROBLEMS,
});

/** The same for one submission of a group, whose link goes on, or stops for good with `save`. */
const groupErrorMessages = (words: Words): ReturnType<typeof errorMessages> => ({
  ...errorMessages(words),
  taken: `Another sender's key arrived, so ${words.gone}.`,
  save: `The folder or disk can't take the ${words.thing}, so ${words.removed} and the link takes no new submission.`,
});
