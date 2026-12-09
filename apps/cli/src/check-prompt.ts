// Asks on the terminal whether the sender sees the same safety number, for `fidant request --check`
// (0126 points 4 and 5). Raw mode is on only while it asks. Keys typed before the number showed wait
// in the terminal and arrive here, so every key but Ctrl-C is dropped for ARM_MS, and the question
// shows only then. A signal is the caller's to handle: it ends the run, which aborts `signal`.

import { errorReason, printable } from "./printable.ts";
import { rawTerminal } from "./raw-terminal.ts";

/** How long a new number shows before a key counts, as the page's buttons wait (CheckDialog.tsx). */
const ARM_MS = 500;

export type CheckPromptOptions = {
  stdin: Pick<NodeJS.ReadStream, "on" | "off" | "setRawMode" | "resume" | "pause">;
  stderr: { write(text: string): void };
  /** Where the crash handlers go while it asks. */
  events: Pick<NodeJS.Process, "on" | "off">;
  exit(code: number): void;
  /** Ctrl-C, once the terminal is given back. The caller ends the run as SIGINT does. */
  onQuit(): void;
  /** The terminal won't go into raw mode, so nobody can answer. The caller ends the run. */
  onUnreadable(): void;
};

/**
 * Shows `number` and resolves with the answer: true for `y`, false for `n`. Never rejects. Also
 * resolves false once `signal` aborts, and after onQuit or onUnreadable, which must therefore abort
 * `signal` before they return, or that false reads as "it differs". The terminal is given back
 * before any of these.
 */
export function askMatch(
  number: string,
  signal: AbortSignal,
  options: CheckPromptOptions,
): Promise<boolean> {
  const { stdin, stderr, events, exit } = options;
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    let armed = false;
    let timer: NodeJS.Timeout | undefined;
    let immediate: NodeJS.Immediate | undefined;
    const stop = () => {
      clearTimeout(timer);
      clearImmediate(immediate);
      signal.removeEventListener("abort", onAbort);
      terminal.release();
    };
    const onAbort = () => {
      stop();
      resolve(false);
    };
    const onText = (text: string) => {
      if (text.includes("\x03")) {
        stop();
        options.onQuit();
        resolve(false);
      } else if (armed && (text === "y" || text === "n")) {
        // Only a read that is exactly the key: pasted text never answers.
        stop();
        resolve(text === "y");
      }
    };
    const onCrash = (error: unknown) => {
      try {
        stop();
        stderr.write(`${errorReason(error)}\n`);
      } finally {
        exit(1);
      }
    };
    let terminal: ReturnType<typeof rawTerminal>;
    try {
      terminal = rawTerminal({ stdin, events, onText, onCrash });
    } catch {
      options.onUnreadable();
      resolve(false);
      return;
    }
    signal.addEventListener("abort", onAbort);
    stderr.write(`Safety number: ${printable(number)}\n`);
    timer = setTimeout(() => {
      // After a stall Node runs this timer before it reads stdin; setImmediate comes after that
      // read, so a key that was already waiting is still dropped.
      immediate = setImmediate(() => {
        armed = true;
        stderr.write("Press y if the sender sees the same number, n if it differs.\n");
      });
    }, ARM_MS);
  });
}
