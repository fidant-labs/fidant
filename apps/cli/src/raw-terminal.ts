// Puts the terminal in raw mode for the CLI's key readers (the menu, the secret prompt, + under
// --print-links and the questions of `fidant request`) and gives it back.
// Reads arrive as text, decoded across reads, so a character split between two reads arrives
// whole. A crash would otherwise leave the terminal in raw mode, so while the helper holds it, an
// uncaught exception or unhandled rejection restores the terminal before the caller's onCrash
// writes what it may and exits. So does a terminal that goes away while the CLI ignores SIGHUP, as
// under nohup: nobody is left to answer.

import { StringDecoder } from "node:string_decoder";

export type RawTerminalOptions = {
  stdin: Pick<NodeJS.ReadStream, "on" | "off" | "setRawMode" | "resume" | "pause">;
  /** Where the crash handlers go. */
  events: Pick<NodeJS.Process, "on" | "off">;
  /** Each read as text; a UTF-8 character split across reads arrives whole, with the later read. */
  onText(text: string): void;
  /**
   * The caller's own teardown, run once by restore() after raw mode is off and stdin paused.
   * A throw is ignored.
   */
  onRestore?(): void;
  /**
   * An uncaught exception or unhandled rejection, called after restore(). It writes what it may
   * and exits, now or later.
   */
  onCrash(error: unknown): void;
  /** The terminal went away, called after restore(): for a run that goes on or ends another way. */
  onGone?(): void;
};

export type RawTerminal = {
  /**
   * Gives the terminal back: stops listening for data, leaves raw mode, pauses stdin, runs
   * onRestore. Runs once. The crash handlers stay.
   */
  restore(): void;
  /** restore(), then removes the crash handlers. Idempotent. */
  release(): void;
};

/** Switches the terminal to raw mode and passes each read to onText until restore(). */
export function rawTerminal(options: RawTerminalOptions): RawTerminal {
  const { stdin, events } = options;
  const decoder = new StringDecoder("utf8");
  let restored = false;

  const onData = (data: Buffer | string) => {
    options.onText(typeof data === "string" ? data : decoder.write(data));
  };

  const restore = () => {
    if (restored) {
      return;
    }
    restored = true;
    stdin.off("data", onData);
    stdin.off("end", onGone);
    stdin.off("error", onGone);
    try {
      stdin.setRawMode(false);
    } catch {
      // The terminal may be gone (SIGHUP); still give the rest back.
    }
    try {
      stdin.pause();
    } catch {
      // Same.
    }
    try {
      options.onRestore?.();
    } catch {
      // The caller's teardown failing never keeps the terminal.
    }
  };
  const crash = (error: unknown) => {
    try {
      restore();
    } finally {
      options.onCrash(error);
    }
  };
  const onGone = (error: unknown = new Error("the terminal is gone")) => {
    if (!options.onGone) {
      crash(error);
      return;
    }
    restore();
    options.onGone();
  };
  const release = () => {
    restore();
    events.off("uncaughtException", crash);
    events.off("unhandledRejection", crash);
  };

  // `on`, not `once`: a second error before the exit must not reach Node's default handler.
  events.on("uncaughtException", crash);
  events.on("unhandledRejection", crash);
  try {
    stdin.setRawMode(true);
    stdin.on("data", onData);
    stdin.on("end", onGone);
    stdin.on("error", onGone);
    stdin.resume();
  } catch (error) {
    release();
    throw error;
  }
  return { restore, release };
}
