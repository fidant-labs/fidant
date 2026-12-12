// What `fidant request` and `fidant receive` do around one receiving run (0106, 0146): they time
// --wait, end the run on a signal, and ask y or n questions on the terminal (check-prompt.ts).
// Each question starts a full --wait window. Only the safety number's words are here; the rest, and
// the exit codes, are the command's own.

import { askKey, type CheckPromptOptions } from "./check-prompt.ts";
import { SIGNAL_EXIT } from "./exit-codes.ts";
import { type IdleTimer, idleTimer } from "./idle-timer.ts";
import { printable } from "./printable.ts";

export function terminalRun(options: {
  /** How long to wait, validated by waitMilliseconds. */
  waitMs: number;
  err: { write(text: string): void };
  /** Where SIGHUP, SIGINT and SIGTERM arrive, and crashes at a question. */
  events: Pick<NodeJS.Process, "on" | "off">;
}) {
  const { waitMs, err, events } = options;
  let timer: IdleTimer | undefined;
  let running: { stop(): Promise<unknown> } | undefined;
  const state: {
    /** The signal, or Ctrl-C at a question, that stopped the run. */
    signalled: keyof typeof SIGNAL_EXIT | undefined;
    /** --wait ran out. */
    timedOut: boolean;
    /** The last question's connection ended before an answer; the command resets it once it said so. */
    unanswered: boolean;
  } = { signalled: undefined, timedOut: false, unanswered: false };
  const self = {
    state,
    /** Stops --wait at the accept; a later question starts it again. */
    stopWait: () => timer?.stop(),
    /** Waits for `run` to end: `timeUp` is called when --wait runs out, and stop() on a signal. */
    async ended<T>(run: { done: Promise<T>; stop(): Promise<T> }, timeUp: () => void): Promise<T> {
      running = run;
      timer = idleTimer(waitMs, () => {
        state.timedOut = true;
        timeUp();
      });
      // A signal stops the run, which closes its sockets with 1000 and removes every unsaved file.
      // `on`, not `once`: a repeat while it winds down must not reach the default action, which would
      // kill the process and leave the partial file. The finally block removes the listeners.
      const onSignal = (signal: NodeJS.Signals) => {
        state.signalled ??= signal as keyof typeof SIGNAL_EXIT;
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
    },
    /**
     * Asks on the terminal `keys`, for a full --wait window, while `ended` waits for the run.
     * `shown` is written as given (askKey). `unreadable`: what to say when the terminal can't be read.
     */
    async askOn(
      keys: CheckPromptOptions["stdin"],
      shown: string,
      question: string,
      unreadable: string,
      signal: AbortSignal,
    ): Promise<boolean> {
      timer?.update(true);
      const answer = await askKey(shown, question, signal, {
        stdin: keys,
        stderr: err,
        events,
        exit: (code) => process.exit(code),
        // Both stop the receiver at once, which aborts `signal`, so neither reads as `n`.
        onQuit() {
          state.signalled ??= "SIGINT";
          void running?.stop();
        },
        onUnreadable() {
          err.write(`${printable(unreadable)}\n`);
          void running?.stop();
        },
      });
      state.unanswered = !answer && signal.aborted;
      return answer;
    },
    /** askOn, about a connection's safety `number` (0126). */
    askNumber: (keys: CheckPromptOptions["stdin"], number: string, signal: AbortSignal) =>
      self.askOn(
        keys,
        `Safety number: ${printable(number)}`,
        "Press y if the sender sees the same number, n if it differs.",
        "The terminal can't be read, so the safety number can't be confirmed.",
        signal,
      ),
  };
  return self;
}
