// Where the command hands its link over (decision 0061): to the menu, which copies it after `c`,
// shows it after `v` or, on macOS, hands it to the system's share menu after `s` (FID-538), or
// on stdout, which only --print-links allows, only into a pipe or a file, and in CI only into a
// file. Decided before the file or a piped secret is read and before any request.
// Several `--to` names print one `name<TAB>link` line each (0070), once namesProblem passes them.

import { MAX_LINKS } from "@fidant/protocol";
import { MAX_NAME } from "./menu-state.ts";

export interface LinkOutputInput {
  printLinks: boolean;
  /** -y, --no-interactive. */
  noInteractive: boolean;
  browser: boolean;
  stdinTTY: boolean;
  stdoutTTY: boolean;
  /** Whether stdout is a regular file, as in `> links.tsv`. */
  stdoutIsFile: boolean;
  env: Record<string, string | undefined>;
}

export type LinkOutput = { output: "menu" | "print" | "browser" } | { problem: string };

export const NEEDS_FLAG =
  "Without the menu, the link goes only to stdout: add --print-links. Whatever reads stdout gets the link and its key.";
export const ON_TERMINAL =
  "--print-links won't print on a terminal, where the link would stay in the scrollback. Pipe it to a program or a file, or leave out --print-links and -y for the menu.";
export const IN_CI =
  "In CI, --print-links prints only into a file (> links.tsv): the job log keeps what stdout prints.";
export const WITH_BROWSER =
  "--print-links can't be used with --browser: the send page hands links over itself.";
export const TOO_MANY_NAMES = `--to names at most ${MAX_LINKS} recipients.`;
export const NAME_CONTROL =
  "A --to name can't hold a tab, a line break or another control character.";
export const NAME_BLANK = "A --to name can't be blank.";
export const NAME_TOO_LONG = `A --to name can be at most ${MAX_NAME} characters.`;
export const NAME_TWICE = "Two --to names are the same: give each recipient its own name.";

/** Whether `CI` says the command runs in CI: set to anything but "", "false" or "0". */
export function inCI(env: Record<string, string | undefined>): boolean {
  const value = env.CI;
  return value !== undefined && value !== "" && value !== "false" && value !== "0";
}

export function linkOutput(input: LinkOutputInput): LinkOutput {
  if (input.browser) {
    return input.printLinks ? { problem: WITH_BROWSER } : { output: "browser" };
  }
  // A piped secret holds stdin, so it never gets the menu.
  if (!input.printLinks && !input.noInteractive && input.stdinTTY && input.stdoutTTY) {
    return { output: "menu" };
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
  return { output: "print" };
}

// The menu's own rule for a typed name (menu-state.ts).
const CONTROL = /[\p{Cc}\p{Cf}]/u;

/**
 * Why the `--to` names, as given, can't be printed as `name<TAB>link` lines (0070), or undefined.
 * Each name is checked for control and format characters as given, and trimmed for the rest.
 * The message names no name: one with a control character would act on the terminal.
 */
export function namesProblem(names: readonly string[]): string | undefined {
  if (names.length > MAX_LINKS) {
    return TOO_MANY_NAMES;
  }
  const seen = new Set<string>();
  for (const given of names) {
    if (CONTROL.test(given)) {
      return NAME_CONTROL;
    }
    const name = given.trim();
    if (name === "") {
      return NAME_BLANK;
    }
    if ([...name].length > MAX_NAME) {
      return NAME_TOO_LONG;
    }
    if (seen.has(name)) {
      return NAME_TWICE;
    }
    seen.add(name);
  }
  return undefined;
}
