// Reads keys on the terminal while --print-links runs with --to names, so + can add a recipient
// without the menu (0061, 0073). Runs the Name: line (name-line.ts) on stderr and keeps it below
// every other status line: a line logged while it is open is written above it, and the line is
// drawn again. Nothing here sees a link: the caller prints it on stdout. Only names typed after +
// are echoed, on stderr.
//
// In raw mode Ctrl-C arrives as a key (onQuit), and the shell's job control can't stop the
// command with Ctrl-Z. A signal is the caller's to handle; it calls stop(). A crash would
// otherwise leave the terminal in raw mode, so while keys are read it restores the terminal,
// writes the reason through printable and exits with 1, as the menu does.

import { StringDecoder } from "node:string_decoder";
import { parseKeys } from "./menu-state.ts";
import { CLOSED, drawLine, ERASE_LINE, type NameLine, pressLine } from "./name-line.ts";
import { printable } from "./printable.ts";

/** The terminal and the process the reader uses; tests pass their own. */
export type AddKeysIo = {
  stdin: Pick<NodeJS.ReadStream, "on" | "off" | "setRawMode" | "resume" | "pause">;
  stderr: { write(text: string): void };
  /** Where the crash handlers go while keys are read. */
  events: Pick<NodeJS.Process, "on" | "off">;
  exit(code: number): void;
};

export type AddKeysOptions = AddKeysIo & {
  /**
   * Enter with a name that isn't blank, trimmed. The line is already erased and closed, so lines
   * logged here are written plainly. Returns true to open the line again with the typed text,
   * as for a name that is taken.
   */
  onSubmit(name: string): boolean;
  /** Ctrl-C, line open or not. The line is erased first; the caller ends the run as SIGINT does. */
  onQuit(): void;
};

export type KeyReader = {
  /** Writes a status line on stderr, through printable, above the Name: line while it is open. */
  log(line: string): void;
  /**
   * Gives the terminal back as it was: erases the Name: line if it is open, leaves raw mode,
   * pauses stdin and removes the reader's listeners. Runs once; returns whether the line was
   * open then. log() still writes afterwards.
   */
  stop(): boolean;
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Switches the terminal to raw mode and reads keys until stop(). */
export function readKeys(options: AddKeysOptions): KeyReader {
  const { stdin, stderr, events, exit } = options;
  const decoder = new StringDecoder("utf8");
  let line: NameLine = CLOSED;
  let stopped = false;
  const isOpen = () => !stopped && line.text !== undefined;

  const log = (text: string) => {
    const open = isOpen();
    stderr.write(`${open ? ERASE_LINE : ""}${printable(text)}\n`);
    if (open) {
      stderr.write(drawLine(line.text as string));
    }
  };

  const onData = (data: Buffer | string) => {
    const input = typeof data === "string" ? data : decoder.write(data);
    for (const key of parseKeys(input)) {
      // A key before this one may have stopped the reader (Ctrl-C, the run's end); the rest of
      // the chunk is dropped.
      if (stopped) {
        return;
      }
      const wasOpen = line.text !== undefined;
      const update = pressLine(line, key);
      line = update.state;
      const effect = update.effect;
      switch (effect.type) {
        case "open":
        case "draw":
          stderr.write(drawLine(line.text as string));
          break;
        case "cancel":
          stderr.write(ERASE_LINE);
          break;
        case "quit":
          if (wasOpen) {
            stderr.write(ERASE_LINE);
          }
          stop();
          options.onQuit();
          break;
        case "submit":
          stderr.write(ERASE_LINE);
          if (options.onSubmit(effect.name) && !stopped) {
            line = { text: effect.text };
            stderr.write(drawLine(effect.text));
          }
          break;
        case "none":
          break;
      }
    }
  };

  const unlisten = () => {
    stdin.off("data", onData);
    events.off("uncaughtException", onCrash);
    events.off("unhandledRejection", onCrash);
  };
  const stop = (): boolean => {
    if (stopped) {
      return false;
    }
    const open = isOpen();
    stopped = true;
    line = CLOSED;
    unlisten();
    try {
      stdin.setRawMode(false);
    } catch {
      // The terminal may be gone (SIGHUP); still try to give the rest back.
    }
    try {
      stdin.pause();
      if (open) {
        stderr.write(ERASE_LINE);
      }
    } catch {
      // Nothing left to write to.
    }
    return open;
  };
  const onCrash = (error: unknown) => {
    try {
      stop();
      stderr.write(`${printable(message(error))}\n`);
    } finally {
      exit(1);
    }
  };

  // `on`, not `once`: a second error before the exit must not reach Node's handler.
  events.on("uncaughtException", onCrash);
  events.on("unhandledRejection", onCrash);
  try {
    stdin.setRawMode(true);
    stdin.on("data", onData);
    stdin.resume();
  } catch (error) {
    stop();
    throw error;
  }
  return { log, stop };
}
