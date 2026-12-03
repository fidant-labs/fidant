// Where the command hands its link over (decision 0061): to the menu, which copies it after `c`
// or shows it after `s`, or on stdout, which only --print-links allows, only into a pipe or a file, and in
// CI only into a file. Decided before the file or a piped secret is read and before any request.

export interface LinkOutputInput {
  printLinks: boolean;
  /** -y, --no-interactive. */
  noInteractive: boolean;
  browser: boolean;
  /** Whether --to named a recipient. */
  to: boolean;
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
// Several named links without the menu are FID-612's.
export const TO_WITH_PRINT =
  "--to can't be used with --print-links yet: without the menu the command makes one link.";
export const TO_WITHOUT_MENU =
  "--to needs the menu, which opens in a terminal without -y or --print-links.";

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
  if (input.to) {
    return { problem: input.printLinks ? TO_WITH_PRINT : TO_WITHOUT_MENU };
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
