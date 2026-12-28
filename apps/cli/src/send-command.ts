// The terminal side of `fidant <file>` without the menu (--print-links, 0061): prints the link,
// or one name<TAB>link line per --to name (0070), on stdout and status and progress on stderr,
// and turns the outcomes into one exit code. With a secret text in the send it prints no progress,
// since that would show the secret's length, also beside files whose sizes the sender knows, and
// never the secret itself. A frame version mismatch gets the
// menu's words (send-words.ts), as a sentence. With --to names on a terminal, + adds a recipient
// while it runs (add-keys.ts, 0080). With fidant submit (0063) it prints nothing on stdout: it sends on
// the request link, and stderr shows the job's key fingerprint for the requester to paste into their request page,
// then, on a terminal only, the name the requester gave, as not verified (0145), and the label and
// kind of each field the request asks for, and why it can't fill the request's form when it can't
// (sender.ts, 0107, 0129). A label is class M (0001), and the name is held to its rule: stderr that
// isn't a terminal is most likely a CI job's log (0063), so there it prints neither. With `typed`, a person then types each of the form's texts at a hidden prompt under its
// label (secret-input.ts), and with `pickOn` the numbers of the options to pick, at a prompt under
// the field's numbered options that echoes them (pick.ts, 0130). Status lines go above the open
// one. With `checkOn` (--check, 0127) it first asks there whether the requester's side shows the
// same safety number (check-prompt.ts), and nothing is asked for or sent before a yes. Progress and
// sizes are hidden once a pick or a typed text is in the answer.

import { stat } from "node:fs/promises";
import { OWN_FINGERPRINT_LABEL, type RequestTarget } from "@fidant/transfer/request";
import { CHECK_ATTEMPTS } from "@fidant/transfer/sender-state";
import { type AddKeysIo, type KeyReader, readKeys } from "./add-keys.ts";
import { askKey, type CheckPromptOptions } from "./check-prompt.ts";
import { EXIT, SEVERITY, SIGNAL_EXIT } from "./exit-codes.ts";
import { installKind, upgradeHow } from "./install.ts";
import { NO_MORE_LINKS, RUN_ENDED, typedNameProblem } from "./link-output.ts";
import { ERASE_LINE } from "./name-line.ts";
import { type ChoiceField, pickList, pickPrompt, typedAnswer } from "./pick.ts";
import { errorReason, printable } from "./printable.ts";
import { eraseDrawn, fieldPrompt, promptSecret, type SecretPromptIo } from "./secret-input.ts";
import { type AddRecipient, type SendOutcome, send } from "./send.ts";
import { formatBytes, RECIPIENT_OUTDATED_WORDS, senderOutdatedWords } from "./send-words.ts";
import type { SenderInput, SenderSeams } from "./sender.ts";
import type { SignalingServer } from "./signaling.ts";

/** Where the CLI writes: the link to `out`, everything else to `err`. */
export type SendIO = {
  out(line: string): void;
  err: {
    write(text: string): void;
    isTTY?: boolean;
    /** A terminal's width, read while a question is open. */
    readonly columns?: number | undefined;
  };
};

const processIO: SendIO = {
  out: (line) => console.log(line),
  err: process.stderr,
};

/** What the CLI prints when the connection can't carry the secret text, or a lone pick, in one chunk. */
export const UNSENDABLE =
  "Nothing was sent, because the text's length would have shown on this connection.";

/** The end line when a request's form asks for something this run doesn't send; the reason is logged before it. */
export const UNFILLABLE = "Nothing was sent.";

/** The end line when the request's side connected as often as one run allows (0127 point 7). */
const USED_UP = `The connection to the requester's side ended ${CHECK_ATTEMPTS} times, so this run makes no more. Run fidant submit again to retry.`;

/** The end line when the person at the terminal said that the safety numbers differ (0127). */
const DIFFERS =
  "The safety numbers don't match, so nothing was sent. The link may not be theirs, or someone may be in between. Ask the person who wants this for a new request link, sent another way than this one.";

/** The end line when --check met a group's link, which has no safety number (0127 point 8). */
const NO_NUMBER =
  "This request is open to a group, and a group's link has no safety number, so nothing was sent. Ask for a link for one person.";

/** The end line when the request's side stopped the submission after accepting it (0125). Only one with `files` can be too large (0222). */
const tooSlow = (files: boolean) =>
  `The requester's side stopped the submission before all of it had arrived${files ? ": it took too long, or the files are larger than they take. If the files may be too large, ask how much they take. Otherwise, run" : ", most likely because it took too long. Run"} fidant submit again to retry.`;

/** The end line when the request's page proved that its link has closed (0227). */
const CLOSED =
  "This request link has closed: the person who asked takes no more submissions on it. Yours wasn't confirmed as received. Ask them for a new link if you still need to submit.";

/**
 * What the CLI prints when the server still holds the request it submits to for another
 * connection: most likely another sender, since a refusal just after the CLI lost its own
 * connection doesn't count (sender.ts).
 */
export const TAKEN =
  "The server still held this request for another connection, most likely another sender, so nothing was sent.";

/**
 * Sends the files at `paths`, then the secret `texts` (checked by secretProblem), on one link, or
 * one per name (checked by namesProblem), or with `target` also the `picks` (sender.ts checks them
 * against the form), and returns the exit code.
 */
export async function runSend(
  options: SenderInput & {
    origin: string;
    signalingUrl: string;
    relayUrls: SignalingServer["relayUrls"];
    /** How long to wait for each recipient to start the download (see send.ts), validated by waitMilliseconds. */
    waitMs: number;
    relay?: boolean;
    /** The sender's own name, checked by fromProblem. */
    from?: string;
    /** The --to names, trimmed. Empty: one unnamed link, printed bare. */
    names?: readonly string[];
    /** With fidant submit: the job's side of the request link (joinRequest). Then `names` is empty. */
    target?: RequestTarget;
    /** How to upgrade this CLI (install.ts's upgradeHow); by default for how this copy was installed. */
    upgrade?: string;
    /** For tests: stdout and stderr, and the sender's seams. */
    io?: SendIO;
    sender?: SenderSeams;
    /**
     * The terminal to read + from while the run goes on, with --to names only. main.ts passes it
     * only when stdin and stderr are terminals and the CLI runs in the foreground; without
     * it, stdin is never touched.
     */
    keys?: AddKeysIo["stdin"];
    /**
     * The terminal to type the texts of a request's form on, with `target` only and no `texts`,
     * and only when stderr is a terminal too: it shows the prompts.
     */
    typed?: SecretPromptIo["stdin"];
    /**
     * The terminal to answer the choice fields of a request's form on, with `target` only and no
     * `picks`. main.ts passes it only when the CLI may ask (0130 point 4). A run that has it may
     * still send files only, if that is what the form asks for.
     */
    pickOn?: SecretPromptIo["stdin"];
    /**
     * The terminal to answer about the safety number on (--check, 0127), with `target` only.
     * main.ts passes it only when stdin and stderr are terminals and the CLI runs in the foreground.
     */
    checkOn?: CheckPromptOptions["stdin"];
    /** For tests: where SIGHUP, SIGINT and SIGTERM arrive, and crashes while keys or a text are read; `process` by default. */
    events?: Pick<NodeJS.Process, "on" | "once" | "off">;
    /** For tests: how a crash while keys or a text are read exits; `process.exit` by default. */
    exit?: (code: number) => void;
  },
): Promise<number> {
  const { out, err } = options.io ?? processIO;
  const { checkOn, typed, pickOn } = options;
  const texts = options.texts ?? [];
  const secret = texts.length > 0 || typed !== undefined;
  const paths = options.paths ?? [];
  const picks = options.picks ?? [];
  // Whether the answer holds a pick. One that could be asked for doesn't count until it is.
  let picked = picks.length > 0;
  // A send of several items is a transfer, as the menu says it, and so are picks, and typed texts,
  // whose number only the form tells. So is a run that was given nothing.
  const what = () =>
    typed || picked || paths.length + texts.length !== 1 ? "transfer" : secret ? "secret" : "file";
  const input: SenderInput = {
    paths,
    texts,
    picks,
  };
  const names = options.names ?? [];
  const named = names.length > 0;
  // Set while + is read: status lines then go above the Name: line.
  let reader: KeyReader | undefined;
  // The prompt while one is open, with the digits typed at a question's, else "": status lines then
  // go above it.
  let prompt = "";
  // Whether the prompt is a question's, which is ASCII, so the rows it takes can be counted.
  let question = false;
  const erasePrompt = () => prompt && eraseDrawn(prompt, question ? err.columns : undefined);
  const log = (line: string) =>
    reader ? reader.log(line) : err.write(`${erasePrompt()}${printable(line)}\n${prompt}`);
  const reads = named && options.keys !== undefined;
  const upgrade = () => options.upgrade ?? upgradeHow(installKind());
  // The last 10 % step each link's progress line showed.
  const shown = new Map<string, number>();
  // Whether the one rewritten progress line was drawn, which the end line must not follow on.
  let progressDrawn = false;
  let linked = 0;
  // A signal ends the run through send()'s abort, so the sender closes its socket with 1000
  // (capped at CLOSE_WAIT_MS) rather than leaving the server a 1006 (0033), and the CLI
  // exits 128 plus the signal's number, as the menu does, with no end line.
  const events = options.events ?? process;
  const abort = new AbortController();
  // The exit code once a signal, or a cancelled prompt, ended the run.
  let stopped: number | undefined;
  const stop = (code: number) => {
    stopped ??= code;
    reader?.stop();
    abort.abort();
  };
  const onSignal = (signal: NodeJS.Signals) =>
    stop(SIGNAL_EXIT[signal as keyof typeof SIGNAL_EXIT]);
  const exit = options.exit ?? ((code: number) => process.exit(code));
  // Settles once the last prompt has given the terminal back.
  let released: Promise<unknown> | undefined;
  /** Asks at the prompt `wanted` on `stdin`: for a hidden text, or with `pick` for echoed numbers. */
  const ask = async (
    stdin: SecretPromptIo["stdin"] | undefined,
    wanted: string,
    signal: AbortSignal,
    pick?: { list: string; check: SecretPromptIo["check"] },
  ): Promise<string> => {
    question = pick !== undefined;
    let list = pick?.list ?? "";
    const asked = promptSecret({
      ...(stdin && { stdin }),
      ...(pick && {
        check: pick.check,
        echo(digits) {
          prompt = wanted + digits;
        },
      }),
      stderr: {
        get columns() {
          return err.columns;
        },
        write(text) {
          if (text.endsWith(wanted)) {
            // Drawn only now, after what was typed ahead is dropped: a status line before it has
            // no prompt to draw again. The list goes with the first one, so nothing parts them.
            prompt = wanted;
            if (list) {
              err.write(list);
              list = "";
            }
          } else if (text === "\r\n") {
            // Answered or cancelled: a line before the prompt settles doesn't draw it again.
            prompt = "";
          }
          err.write(text);
        },
      },
      events,
      exit,
      signal,
      prompt: wanted,
      // Keys typed while the CLI waited for the form are not this answer.
      discardEarly: true,
    });
    released = asked.catch(() => {});
    try {
      const result = await asked;
      if ("text" in result) {
        return result.text;
      }
      if (result.cancelled !== "aborted") {
        // As at the prompt before a send (main.ts): Ctrl-C exits 130, Ctrl-D 1.
        stop(result.cancelled === "ctrl-c" ? SIGNAL_EXIT.SIGINT : EXIT.error);
      }
    } catch {
      prompt = "";
      log("The terminal can't be read, so nothing was sent.");
      stop(EXIT.error);
    }
    throw new Error("nothing was typed");
  };
  const askText = (label: string, signal: AbortSignal) => ask(typed, fieldPrompt(label), signal);
  const askPick = async (field: ChoiceField, signal: AbortSignal): Promise<string> => {
    picked = true;
    const numbers = await ask(pickOn, pickPrompt(field), signal, {
      list: pickList(field),
      check(numbers) {
        const answer = typedAnswer(field, numbers);
        return "problem" in answer ? answer.problem : undefined;
      },
    });
    // The prompt took them, so they are an answer.
    return (typedAnswer(field, numbers) as { text: string }).text;
  };
  /** Asks about a connection's number: undefined when it, or the run, ended first. */
  const askNumber = async (
    stdin: CheckPromptOptions["stdin"],
    number: string,
    signal: AbortSignal,
  ): Promise<boolean | undefined> => {
    const same = await askKey(
      `Safety number: ${number}\nAsk the person who wants this to read theirs to you by phone or in person, not in the messages the link came in. If they see no number, don't send: press n, and ask for a new link another way.`,
      "Press y if it is the same number, n if it differs.",
      signal,
      {
        stdin,
        stderr: err,
        events,
        exit,
        onQuit: () => stop(SIGNAL_EXIT.SIGINT),
        onUnreadable() {
          log("The terminal can't be read, so the safety number can't be confirmed.");
          stop(EXIT.error);
        },
      },
    );
    if (stopped !== undefined) {
      return undefined;
    }
    if (signal.aborted) {
      log("The connection ended before you answered.");
      return undefined;
    }
    return same;
  };
  // Every name this run has had, ended recipients' included: a typed one may not repeat any.
  const had = [...names];
  let recipients = names.length;
  let ended = 0;
  // True while a name typed after + is being added, so its link prints as an added one.
  let adding = false;
  /** Starts reading + once the --to links are out. */
  const startKeys = (add: AddRecipient) => {
    if (!options.keys || stopped !== undefined) {
      return;
    }
    try {
      reader = readKeys({
        stdin: options.keys,
        stderr: err,
        events,
        exit,
        // Ctrl-C ends the run as SIGINT does, line open or not.
        onQuit: () => onSignal("SIGINT"),
        onSubmit(name) {
          const problem = typedNameProblem(name, had);
          if (problem) {
            log(problem);
            return true;
          }
          adding = true;
          let added: ReturnType<AddRecipient>;
          try {
            added = add(name);
          } finally {
            adding = false;
          }
          if (added === "added") {
            had.push(name);
          } else if (added === "full") {
            log(NO_MORE_LINKS);
          } else {
            log(RUN_ENDED);
            reader?.stop();
          }
          return false;
        },
      });
    } catch {
      // A terminal that won't go into raw mode (readKeys has put it back) costs the run only
      // +: its links are out and its recipients are waited for. The hint above promised +.
      log("+ is off: the terminal can't be read.");
    }
  };
  for (const signal of Object.keys(SIGNAL_EXIT)) {
    events.on(signal, onSignal);
  }
  const { target } = options;
  if (target) {
    // Once, before the link is hosted. A fingerprint comes from a public key only: not secret.
    log(`${OWN_FINGERPRINT_LABEL} ${target.fingerprint}`);
    log("Give it to whoever asked: their request page checks it. Waiting for the page to connect…");
  }
  let results: Awaited<ReturnType<typeof send>>;
  try {
    results = await send({
      ...input,
      origin: options.origin,
      signalingUrl: options.signalingUrl,
      relayUrls: options.relayUrls,
      relay: options.relay ?? false,
      ...(options.from && { from: options.from }),
      waitMs: options.waitMs,
      names,
      log,
      ...(options.sender && { sender: options.sender }),
      ...(target && { target: { link: target.link, jobKey: target.jobKey } }),
      // Once per connection, terminal or not, so a CI job's log has it for the requester to
      // compare (0120 point 4). Not secret: it comes from this connection's certificates.
      ...(target && {
        onCheckNumber: (number: string) =>
          err.write(
            `${err.isTTY ? erasePrompt() || ERASE_LINE : ""}Safety number: ${number}\n${prompt}`,
          ),
      }),
      ...(err.isTTY && {
        // Over the rewritten progress line, if one is shown; the next progress draws it again.
        onRequester: (name: string) =>
          err.write(`\r\x1b[KRequest from ${printable(name)} (not verified)\n`),
        onLabel: (label: string) =>
          err.write(`\r\x1b[KThe request asks for: ${printable(label)}\n`),
      }),
      ...(checkOn && {
        askNumber: (number: string, signal: AbortSignal) => askNumber(checkOn, number, signal),
      }),
      ...(typed && { askText }),
      ...(pickOn && picks.length === 0 && { askPick }),
      onLink(name, url) {
        // The link carries the recipient's key: it goes to stdout only, once, and only with
        // --print-links into a pipe or a file (0061, link-output.ts). A name has no tab or line
        // break (namesProblem), so each line splits at its one tab.
        out(named ? `${name}\t${url}` : url);
        linked += 1;
        if (adding) {
          // One added with +: it counts until it ends.
          recipients += 1;
          log(`${name}: link printed. Waiting for them to open it…`);
        } else if (names.length > 1) {
          if (linked === names.length) {
            log(
              reads
                ? "Send each link to its recipient, or press + to add one. Waiting for them to open it…"
                : "Send each link to its recipient. Waiting for them to open it…",
            );
          }
        } else {
          log(
            reads
              ? "Send this link to the recipient, or press + to add another. Waiting for them to open it…"
              : "Send this link to the recipient. Waiting for them to open it…",
          );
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
          progressDrawn = true;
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
      onEnd(name, outcome, straight) {
        // A signal's abort ends every recipient as failed; that is no recipient's end to report.
        if (named && stopped === undefined) {
          log(`${name}: ${namedMessageFor(outcome, what(), upgrade(), straight)}`);
        }
        ended += 1;
        // The run ends once every recipient has, even with a Name: line open (0070, 0080).
        if (ended === recipients && reader?.stop() && stopped === undefined) {
          log(RUN_ENDED);
        }
      },
      ...(reads && { onReady: startKeys }),
      signal: abort.signal,
    });
  } catch (error) {
    // As the menu says it: the sender never started, for example because the file went away.
    log(`Could not start sending: ${errorReason(error)}`);
    return EXIT.error;
  } finally {
    // Gives the terminal back before anything else, however the run ended.
    reader?.stop();
    // A prompt that the run's end closed reads on for a moment (secret-input.ts).
    await released;
    for (const signal of Object.keys(SIGNAL_EXIT)) {
      events.off(signal, onSignal);
    }
  }
  if (stopped !== undefined) {
    if (progressDrawn) {
      err.write("\n");
    }
    return stopped;
  }
  if (named) {
    return combinedExitCode(results.map((result) => result.outcome));
  }
  if (progressDrawn) {
    err.write("\n");
  }
  // One unnamed link gives exactly one result.
  const outcome = results[0]?.outcome ?? "failed";
  // As the submit page: empty files alone can't be too large. A file that is gone counts as not empty.
  let files = false;
  for (const path of paths) {
    files ||= (await stat(path).catch(() => undefined))?.size !== 0;
  }
  log(messageFor(outcome, what(), upgrade(), results[0]?.straight, files));
  return exitCodeFor(outcome);
}

/** The menu's words as a sentence: a capital first letter and a full stop. */
function sentence(words: string): string {
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
}

/** The stderr line for each outcome; `what` is "file", "secret" or "transfer", `upgrade` from upgradeHow, `straight` SendResult's. */
export function messageFor(
  outcome: SendOutcome,
  what: string,
  upgrade: string,
  straight = false,
  files = false,
): string {
  switch (outcome) {
    case "delivered":
      return straight
        ? "Delivered straight to their device: the recipient's checksum matches. It didn't go through our relay."
        : "Delivered: the recipient's checksum matches.";
    case "declined":
      return `The recipient declined the ${what}.`;
    case "mismatch":
      return "The recipient's checksum did not match.";
    case "timeout":
      return `Nobody took the ${what} in time.`;
    case "interrupted":
      return `The connection was lost while the ${what} was on its way, and it wasn't confirmed as delivered in time. It may have arrived, so ask them before you send it again.`;
    case "taken":
      return TAKEN;
    case "unsendable":
      return UNSENDABLE;
    case "unfillable":
      return UNFILLABLE;
    case "used-up":
      return USED_UP;
    case "differs":
      return DIFFERS;
    case "no-number":
      return NO_NUMBER;
    case "too-slow":
      return tooSlow(files);
    case "closed":
      return CLOSED;
    case "outdated":
      return sentence(senderOutdatedWords(upgrade));
    case "peer-outdated":
      return sentence(RECIPIENT_OUTDATED_WORDS);
    case "failed":
      return "The transfer failed.";
  }
}

/** A named recipient's end line, after its name, from the same as messageFor. */
export function namedMessageFor(
  outcome: SendOutcome,
  what: string,
  upgrade: string,
  straight = false,
): string {
  switch (outcome) {
    case "delivered":
      return straight
        ? "delivered straight to their device, the checksum matches. It didn't go through our relay."
        : "delivered, the checksum matches.";
    case "declined":
      return `declined the ${what}.`;
    case "mismatch":
      return "the checksum did not match.";
    case "timeout":
      return `nobody took the ${what} in time.`;
    case "interrupted":
      return `the connection was lost while the ${what} was on its way, and it wasn't confirmed as delivered in time. It may have arrived, so ask them before you send it again.`;
    case "taken":
      return TAKEN;
    case "unsendable":
      return UNSENDABLE;
    case "unfillable":
      return UNFILLABLE;
    case "used-up":
      return USED_UP;
    case "differs":
      return DIFFERS;
    case "no-number":
      return NO_NUMBER;
    case "too-slow":
      return tooSlow(false);
    case "closed":
      return CLOSED;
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
    case "closed":
      return EXIT.declined;
    case "mismatch":
    case "unsendable":
    case "unfillable":
    case "used-up":
    case "too-slow":
    case "outdated":
    case "peer-outdated":
    case "failed":
      return EXIT.failed;
    case "timeout":
    case "interrupted":
      return EXIT.timeout;
    case "taken":
    case "differs":
    case "no-number":
      return EXIT.error;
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
  const ranked = SEVERITY.find((code) => codes.has(code));
  if (ranked !== undefined) {
    return ranked;
  }
  // EXIT.error comes only from fidant submit, which has one recipient: never a delivery.
  return codes.has(EXIT.error) ? EXIT.error : EXIT.delivered;
}
