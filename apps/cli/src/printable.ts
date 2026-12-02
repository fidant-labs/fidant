// Text that came from outside the command (a file's name on disk, a recipient's
// name from --to, an error's message, a server's error code) can hold escape
// sequences that the terminal would act on. Everything the command writes to the
// terminal passes such text through here first.

const CONTROL = /[\p{Cc}\p{Cf}]/gu;

/** The text with every control and format character replaced by "?". */
export function printable(text: string): string {
  return text.replace(CONTROL, "?");
}

/** An error's code, like EACCES or EADDRINUSE, or else its message, ready to print. */
export function errorReason(error: unknown): string {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  const reason =
    typeof code === "string" ? code : typeof message === "string" ? message : String(error);
  return printable(reason);
}
