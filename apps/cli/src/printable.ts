// Text that came from outside the CLI (a file's name on disk, a recipient's
// name from --to, an error's message, a server's error code) can hold escape
// sequences that the terminal would act on. Everything the CLI writes to the
// terminal passes such text through here first.

import { isUtf8 } from "node:buffer";
import { getSystemErrorMessage, getSystemErrorName } from "node:util";

// The one rule for characters the CLI won't write as given: control and format
// characters (Cc, Cf: a tab, a line break, an escape, a bidi override) and U+2028 and
// U+2029 (Zl, Zp), which some readers, such as Python's str.splitlines(), take as line ends.
const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const EVERY_UNPRINTABLE = new RegExp(UNPRINTABLE.source, "gu");

/** Whether the text holds a character that printable() would replace. */
export function hasUnprintable(text: string): boolean {
  return UNPRINTABLE.test(text);
}

/** The text with every control, format, line and paragraph separator replaced by "?". */
export function printable(text: string): string {
  return text.replace(EVERY_UNPRINTABLE, "?");
}

/**
 * A received secret as the terminal shows it (0143 point 5): decoded as the page's decodeText does,
 * with line breaks and tabs kept and every other unprintable character replaced by "?". `exact` is
 * false when a character was replaced, invalid UTF-8 included.
 */
export function showable(secret: Uint8Array): { text: string; exact: boolean } {
  const decoded = new TextDecoder("utf-8", { ignoreBOM: true })
    .decode(secret)
    .replaceAll("\r\n", "\n");
  const text = decoded.replace(EVERY_UNPRINTABLE, (c) => (c === "\n" || c === "\t" ? c : "?"));
  return { text, exact: text === decoded && isUtf8(secret) };
}

/**
 * Why an error happened, ready to print: a system error's message in words beside
 * its code, like "permission denied (EACCES)", when its errno names that code; else
 * its code, like EADDRINUSE, or else its message.
 */
export function errorReason(error: unknown): string {
  const { code, errno, message } = (error ?? {}) as {
    code?: unknown;
    errno?: unknown;
    message?: unknown;
  };
  if (typeof code === "string") {
    const words = systemMessage(errno, code);
    return printable(words === undefined ? code : `${words} (${code})`);
  }
  return printable(typeof message === "string" ? message : String(error));
}

/** Why a save failed, as text to follow what it cost, and for a full disk what to do before `again`. */
export function saveReason(end: { problem: string; cause?: unknown }, again: string): string {
  if (end.problem !== "save" || end.cause === undefined) {
    return "";
  }
  const { code } = end.cause as NodeJS.ErrnoException;
  const full = code === "ENOSPC" || code === "EDQUOT";
  return ` The reason: ${errorReason(end.cause)}.${full ? ` Free some space or name a folder on another disk, and ${again}.` : ""}`;
}

/** The system's own words for errno, only when errno is the system error named code. */
function systemMessage(errno: unknown, code: string): string | undefined {
  if (typeof errno !== "number") {
    return undefined;
  }
  try {
    return getSystemErrorName(errno) === code ? getSystemErrorMessage(errno) : undefined;
  } catch {
    // Not a system error number at all (getSystemErrorName throws on 0 or positive).
    return undefined;
  }
}
