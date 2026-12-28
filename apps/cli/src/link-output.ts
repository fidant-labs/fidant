// Where the CLI hands its link over (decision 0061): to the menu, which copies it after `c`,
// shows it after `v` or, on macOS, hands it to the system's share menu after `s` (FID-538), or
// on stdout, which only --print-links allows, only into a pipe or a file, and in CI only into a
// file that none of GitHub's STEP_FILES names (0063, FID-616). Decided before the file or a piped secret is read and before any request.
// Several `--to` names print one `name<TAB>link` line each (0070), once namesProblem passes them.
// fidant submit (0063) hands out no link: it sends on a request link, never with the menu.

import { fstatSync, statSync, writeSync } from "node:fs";
import { MAX_LINKS } from "@fidant/protocol";
import { MAX_NAME } from "./menu-state.ts";
import { errorReason, hasUnprintable } from "./printable.ts";

/** Whether stdout is /dev/null, which is also what Node opens in place of a closed one. */
function isNull(): boolean {
  try {
    const out = fstatSync(1);
    return out.isCharacterDevice() && out.rdev === statSync("/dev/null").rdev;
  } catch {
    return false;
  }
}

/** Writes a link's line to stdout, and throws when nobody can read it there (0252). */
export function writeLink(line: string): void {
  let rest = Buffer.from(`${line}\n`);
  try {
    if (isNull()) {
      throw new Error("stdout is closed or goes to /dev/null");
    }
    // Never past a line that still waits in the stream below.
    while (rest.length > 0 && process.stdout.writableLength === 0) {
      rest = rest.subarray(writeSync(1, rest));
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EAGAIN") {
      throw new Error(
        `the link can't be written to stdout, so nobody can open it: ${errorReason(error)}`,
      );
    }
  }
  if (rest.length > 0) {
    // A full pipe, whose reader is only slow: the stream waits for it with what is left of the line.
    process.stdout.write(rest);
  }
}

export interface LinkOutputInput {
  printLinks: boolean;
  /** -y, --no-interactive. */
  noInteractive: boolean;
  browser: boolean;
  /** fidant submit: sends on a request link, which needs no link handed out. */
  submit: boolean;
  /** --wait was given. */
  wait?: boolean;
  stdinTTY: boolean;
  stdoutTTY: boolean;
  /** Whether stdout is a regular file, as in `> links.tsv`. */
  stdoutIsFile: boolean;
  /** Whether stdout is the same file, by device and inode, as a path in one of STEP_FILES. */
  stdoutIsStepFile: boolean;
  env: Record<string, string | undefined>;
}

export type LinkOutput = { output: "menu" | "print" | "browser" | "submit" } | { problem: string };

export const NEEDS_FLAG =
  "Without the menu, the link goes only to stdout: add --print-links. Whatever reads stdout gets the link and its key.";
export const ON_TERMINAL =
  "--print-links won't print on a terminal, where the link would stay in the scrollback. Pipe it to a program or a file, or leave out --print-links and -y for the menu.";
export const IN_CI =
  "In CI, --print-links prints only into a file (> links.tsv): the job log keeps what stdout prints.";
// The files GitHub Actions gives each step (0063): it shows the summary on the run's page, which
// anyone who can read the run sees, and passes the others on to later steps, jobs and logs.
export const STEP_FILES = [
  "GITHUB_STEP_SUMMARY",
  "GITHUB_OUTPUT",
  "GITHUB_ENV",
  "GITHUB_STATE",
  "GITHUB_PATH",
] as const;
export const IN_STEP_FILE =
  "In CI, --print-links won't print into GitHub's step summary, outputs, environment, state or path files: GitHub shows or passes on what they hold. Print into a file of your own (> links.tsv).";
export const WITH_BROWSER =
  "--print-links can't be used with fidant browser: the send page hands links over itself.";
export const SUBMIT_PRINTS =
  "--print-links can't be used with fidant submit: the request page made the link, so there is none to print.";
// The menu waits until the sender quits; taking --wait there would silently drop it.
export const WAIT_WITH_MENU = "--wait only applies without the menu (--print-links).";
export const TOO_MANY_NAMES = `--to names at most ${MAX_LINKS} recipients.`;
export const NAME_CONTROL =
  "A --to name can't hold a tab, a line break or another control character.";
export const NAME_BLANK = "A --to name can't be blank.";
export const NAME_TOO_LONG = `A --to name can be at most ${MAX_NAME} characters.`;
export const NAME_TWICE = "Two --to names are the same: give each recipient its own name.";

/** Whether `CI` says the CLI runs in CI: set to anything but "", "false" or "0". */
export function inCI(env: Record<string, string | undefined>): boolean {
  const value = env.CI;
  return value !== undefined && value !== "" && value !== "false" && value !== "0";
}

export function linkOutput(input: LinkOutputInput): LinkOutput {
  if (input.browser) {
    return input.printLinks ? { problem: WITH_BROWSER } : { output: "browser" };
  }
  if (input.submit) {
    return input.printLinks ? { problem: SUBMIT_PRINTS } : { output: "submit" };
  }
  // A piped secret holds stdin, so it never gets the menu.
  if (!input.printLinks && !input.noInteractive && input.stdinTTY && input.stdoutTTY) {
    return input.wait ? { problem: WAIT_WITH_MENU } : { output: "menu" };
  }
  if (!input.printLinks) {
    return { problem: NEEDS_FLAG };
  }
  if (input.stdoutTTY) {
    return { problem: ON_TERMINAL };
  }
  if (inCI(input.env) && !input.stdoutIsFile) {
    return { problem: IN_CI };
  }
  if (inCI(input.env) && input.stdoutIsStepFile) {
    return { problem: IN_STEP_FILE };
  }
  return { output: "print" };
}

/** What is wrong with one name, checked the same way for `--to` and for the Name: line. */
type NameFault = "control" | "blank" | "long" | "taken";

/**
 * Checks one name for unprintable characters (printable.ts) as given, and trimmed for the rest:
 * blank, longer than MAX_NAME code points, or equal to a name in `taken`, which holds
 * trimmed names. Returns the trimmed name, or what is wrong with it.
 */
function checkName(given: string, taken: ReadonlySet<string>): { name: string } | NameFault {
  if (hasUnprintable(given)) {
    return "control";
  }
  const name = given.trim();
  if (name === "") {
    return "blank";
  }
  if ([...name].length > MAX_NAME) {
    return "long";
  }
  if (taken.has(name)) {
    return "taken";
  }
  return { name };
}

const TO_PROBLEMS: Record<NameFault, string> = {
  control: NAME_CONTROL,
  blank: NAME_BLANK,
  long: NAME_TOO_LONG,
  taken: NAME_TWICE,
};

/**
 * Why the `--to` names, as given, can't be printed as `name<TAB>link` lines (0070), or undefined.
 * Each name is checked for unprintable characters (printable.ts) as given, and trimmed for the rest.
 * The message names no name: one with a control character would act on the terminal.
 */
export function namesProblem(names: readonly string[]): string | undefined {
  if (names.length > MAX_LINKS) {
    return TOO_MANY_NAMES;
  }
  const seen = new Set<string>();
  for (const given of names) {
    const checked = checkName(given, seen);
    if (typeof checked === "string") {
      return TO_PROBLEMS[checked];
    }
    seen.add(checked.name);
  }
  return undefined;
}

// The Name: line that + opens while --print-links runs (name-line.ts, 0080).
export const NAME_TAKEN = "That name already has a link: give each recipient its own name.";
export const NO_MORE_LINKS = "No more links can be added.";
export const RUN_ENDED = "Every recipient has ended; nobody was added.";
export const TYPED_CONTROL = "A name can't hold a tab, a line break or another control character.";
export const TYPED_BLANK = "A name can't be blank.";
export const TYPED_TOO_LONG = `A name can be at most ${MAX_NAME} characters.`;

const TYPED_PROBLEMS: Record<NameFault, string> = {
  control: TYPED_CONTROL,
  blank: TYPED_BLANK,
  long: TYPED_TOO_LONG,
  taken: NAME_TAKEN,
};

/**
 * Why a name typed on the Name: line can't be added, or undefined. `taken` holds every name
 * this run has had, ended recipients' included, and is compared after trimming both. The
 * line itself drops control characters, stops at MAX_NAME and closes on a blank name
 * without asking, so in practice only NAME_TAKEN comes back; the other checks are the
 * same as for `--to`, so no way of typing gets past them.
 */
export function typedNameProblem(name: string, taken: Iterable<string>): string | undefined {
  const trimmed = new Set<string>();
  for (const given of taken) {
    trimmed.add(given.trim());
  }
  const checked = checkName(name, trimmed);
  return typeof checked === "string" ? TYPED_PROBLEMS[checked] : undefined;
}
