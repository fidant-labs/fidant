// The CLI's exit codes (docs/decisions/0057-command-exit-codes.md). All stay at or below 125,
// clear of the shell's 126 and 127 and of signal exits (128 + N). None but 1 and 124 is one of
// Node's own codes (1, 3 to 7, 9, 10, 12, 13, 14 and 124, https://nodejs.org/api/process.html#exit-codes):
// 1 keeps Node's meaning, an uncaught exception, among the other errors, and 124 means the time
// ran out, as for Node's --process-timeout and GNU timeout(1).

export const EXIT = {
  /** Without the menu, every recipient's checksum matched; with fidant browser, the page took the file and then let go of it. */
  delivered: 0,
  /** Anything else that stops the CLI, a crash included. */
  error: 1,
  /** A bad or conflicting flag, argument or flag value, found before anything is sent. */
  usage: 2,
  /** Without the menu, a recipient declined the file or the secret, or a request link had closed (0227), and none failed. */
  declined: 20,
  /** Without the menu, a recipient's transfer failed: a checksum mismatch, unsendable, outdated or other. */
  failed: 21,
  /** --wait ran out with nobody taking the file or secret, or after a connection was lost once all of it had gone out; without the menu, on a recipient, and none declined or failed. */
  timeout: 124,
} as const;

/**
 * Without the menu, a signal's exit: 128 plus its number, as a shell reports a process the
 * signal ended. The menu and the secret prompt keep their own literals (0057).
 */
export const SIGNAL_EXIT = { SIGHUP: 129, SIGINT: 130, SIGQUIT: 131, SIGTERM: 143 } as const;

/**
 * Without the menu, the run's code when recipients end differently, most severe first; 0 only
 * when every recipient's checksum matched (docs/decisions/0070-several-recipients-without-the-menu.md).
 * Ranked by what each end asks of a person: a failure needs someone to look into it, a decline
 * is the recipient's choice that a retry won't change, and a timeout is the only end a retry may fix.
 */
export const SEVERITY: readonly number[] = [EXIT.failed, EXIT.declined, EXIT.timeout];
