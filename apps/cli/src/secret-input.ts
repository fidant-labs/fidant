// Reads the secret text that `fidant --secret` sends (FID-536): from a pipe, read to its end,
// or from a hidden prompt on the terminal. Never from an argument, which would land in the
// shell's history and the process list. Nothing written here ever holds a character of the
// secret: the prompt echoes nothing, and a refusal names at most the secret's length.

import { StringDecoder } from "node:string_decoder";
import { MAX_TEXT_LENGTH } from "@fidant/transfer/text-secret";

/**
 * The most bytes read from a pipe. A secret of MAX_TEXT_LENGTH UTF-16 units is at most
 * 30,000 bytes of UTF-8, and one line break more; past this the secret is too long whatever
 * it holds, so the rest of the stream is never buffered.
 */
export const MAX_SECRET_BYTES = 40_000;

const max = MAX_TEXT_LENGTH.toLocaleString("en-US");

/** The refusal for a piped secret longer than MAX_SECRET_BYTES, whose length was never counted. */
export const TOO_LONG = `More than ${max} characters. Shorten the secret to share it.`;

/** The prompt, on stderr. */
export const PROMPT = "Secret (not shown; Enter sends it, paste keeps line breaks): ";

/** Why the text can't be sent as a secret, in the page's words, or undefined when it can. */
export function secretProblem(text: string): string | undefined {
  if (text.length === 0) {
    return "Nothing to send: the secret is empty.";
  }
  if (text.length > MAX_TEXT_LENGTH) {
    return `${text.length.toLocaleString("en-US")} of ${max} characters. Shorten the secret to share it.`;
  }
  return undefined;
}

/**
 * Reads a stream to its end. Returns undefined, without reading further, once it has given
 * more than `cap` bytes. The chunks are zeroed once copied.
 */
export async function readSecretStream(
  stream: AsyncIterable<Uint8Array | string>,
  cap = MAX_SECRET_BYTES,
): Promise<Uint8Array | undefined> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for await (const chunk of stream) {
      const bytes = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      chunks.push(bytes);
      total += bytes.length;
      if (total > cap) {
        return undefined;
      }
    }
    const all = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) {
      all.set(chunk, at);
      at += chunk.length;
    }
    return all;
  } finally {
    for (const chunk of chunks) {
      chunk.fill(0);
    }
  }
}

/**
 * The secret in piped bytes: strict UTF-8, with exactly one trailing "\n" or "\r\n" removed
 * (the one `echo` or a file's last line adds) and everything else kept as sent. Zeroes
 * `bytes` once decoded.
 */
export function secretFromBytes(bytes: Uint8Array): { text: string } | { problem: string } {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return { problem: "The secret isn't UTF-8 text." };
  } finally {
    bytes.fill(0);
  }
  if (text.endsWith("\r\n")) {
    text = text.slice(0, -2);
  } else if (text.endsWith("\n")) {
    text = text.slice(0, -1);
  }
  const problem = secretProblem(text);
  return problem ? { problem } : { text };
}

/** The terminal and the process the prompt uses; tests pass their own. */
export type SecretPromptIo = {
  stdin: Pick<NodeJS.ReadStream, "on" | "off" | "setRawMode" | "resume" | "pause">;
  stderr: Pick<NodeJS.WriteStream, "write">;
  /** Where the signal and crash handlers go. */
  events: Pick<NodeJS.Process, "once" | "off">;
  exit(code: number): void;
};

export type PromptResult = { text: string } | { cancelled: "ctrl-c" | "eof" };

/** Exit codes after a signal, as a shell reports them: 128 and the signal's number. */
const SIGNAL_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 } as const;

const PASTE_ON = "\x1b[?2004h";
const PASTE_OFF = "\x1b[?2004l";
const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";

/** Whether the start of `text` could be the start of `marker`, cut off at a chunk's end. */
const cutOff = (text: string, marker: string) =>
  text.length < marker.length && marker.startsWith(text);

/** A control character other than tab: dropped when typed. */
const control = (char: string) => char !== "\t" && /\p{Cc}/u.test(char);

/**
 * Asks for the secret on the terminal, with echo off and nothing drawn while typing. Enter
 * ends the input, except inside a bracketed paste, whose line breaks are kept as "\n";
 * Backspace removes the last character; Ctrl-C cancels, and so does Ctrl-D on an empty
 * input. Escape sequences and other control characters are dropped. A refused secret is
 * asked for again. The terminal is given back as it was however the prompt ends.
 */
export async function promptSecret(io: Partial<SecretPromptIo> = {}): Promise<PromptResult> {
  const {
    stdin = process.stdin,
    stderr = process.stderr,
    events = process,
    exit = (code: number) => process.exit(code),
  } = io;
  const decoder = new StringDecoder("utf8");
  let text = "";
  let pasting = false;
  /** The end of the last chunk that may be the start of a sequence the next chunk finishes. */
  let carry = "";
  let settle: (result: PromptResult) => void = () => {};
  const done = new Promise<PromptResult>((resolve) => {
    settle = resolve;
  });

  const submit = () => {
    const problem = secretProblem(text);
    text = "";
    if (problem) {
      stderr.write(`\r\n${problem}\r\n${PROMPT}`);
      return false;
    }
    stderr.write("\r\n");
    return true;
  };

  /** Handles one chunk of input. Returns once the input has ended. */
  const take = (input: string): PromptResult | undefined => {
    let rest = carry + input;
    carry = "";
    while (rest.length > 0) {
      if (pasting) {
        const end = rest.indexOf(PASTE_END);
        let pasted = end === -1 ? rest : rest.slice(0, end);
        if (end === -1) {
          // Keep back what may be a cut-off end marker, or a "\r" whose "\n" is still to come.
          const marker = pasted.lastIndexOf("\x1b");
          if (marker !== -1 && cutOff(pasted.slice(marker), PASTE_END)) {
            carry = pasted.slice(marker);
            pasted = pasted.slice(0, marker);
          } else if (pasted.endsWith("\r")) {
            carry = "\r";
            pasted = pasted.slice(0, -1);
          }
          rest = "";
        } else {
          pasting = false;
          rest = rest.slice(end + PASTE_END.length);
        }
        text += pasted.replace(/\r\n?/g, "\n");
        continue;
      }
      if (rest.startsWith(PASTE_START)) {
        pasting = true;
        rest = rest.slice(PASTE_START.length);
      } else if (rest.startsWith("\r") || rest.startsWith("\n")) {
        // The input ends here; whatever follows in this chunk is dropped.
        const value = text;
        if (submit()) {
          return { text: value };
        }
        rest = "";
      } else if (rest.startsWith("\x7f") || rest.startsWith("\b")) {
        const chars = Array.from(text);
        chars.pop();
        text = chars.join("");
        rest = rest.slice(1);
      } else if (rest.startsWith("\x03")) {
        return { cancelled: "ctrl-c" };
      } else if (rest.startsWith("\x04")) {
        if (text.length === 0) {
          return { cancelled: "eof" };
        }
        rest = rest.slice(1);
      } else if (rest.startsWith("\x1b[") || rest.startsWith("\x1bO")) {
        // An escape sequence (arrows, function keys): skip it whole, or wait for its end.
        const end = rest.slice(2).search(/[@-~]/);
        if (end === -1) {
          carry = rest;
          rest = "";
        } else {
          rest = rest.slice(end + 3);
        }
      } else if (rest === "\x1b") {
        carry = rest;
        rest = "";
      } else {
        const char = String.fromCodePoint(rest.codePointAt(0) as number);
        if (!control(char)) {
          text += char;
        }
        rest = rest.slice(char.length);
      }
    }
    return undefined;
  };

  let ended = false;
  const onData = (data: Buffer | string) => {
    if (ended) {
      return;
    }
    const result = take(typeof data === "string" ? data : decoder.write(data));
    if (result) {
      ended = true;
      settle(result);
    }
  };

  let restored = false;
  /** Gives the terminal back as it was. Runs once. */
  const restore = () => {
    if (restored) {
      return;
    }
    restored = true;
    stdin.off("data", onData);
    try {
      stdin.setRawMode(false);
    } catch {
      // The terminal may be gone (SIGHUP); still try to give the rest back.
    }
    try {
      stdin.pause();
      stderr.write(PASTE_OFF);
    } catch {
      // Nothing left to write to.
    }
  };
  const unlisten = () => {
    for (const signal of Object.keys(SIGNAL_CODES)) {
      events.off(signal, onSignal);
    }
    events.off("uncaughtException", onCrash);
    events.off("unhandledRejection", onCrash);
  };
  const end = (code: number, crashed: boolean) => {
    try {
      unlisten();
      restore();
    } finally {
      if (crashed) {
        // Not the error's message, which nothing here can promise holds none of the secret.
        stderr.write("\nSomething went wrong while reading the secret.\n");
      }
      exit(code);
    }
  };
  // A signal or a crash would otherwise leave the terminal in raw mode with echo off.
  // In raw mode ctrl-c arrives as a key, but `kill -INT` still sends SIGINT.
  const onSignal = (signal: NodeJS.Signals) =>
    end(SIGNAL_CODES[signal as keyof typeof SIGNAL_CODES] ?? 1, false);
  const onCrash = () => end(1, true);

  try {
    for (const signal of Object.keys(SIGNAL_CODES)) {
      events.once(signal, onSignal);
    }
    events.once("uncaughtException", onCrash);
    events.once("unhandledRejection", onCrash);
    stdin.setRawMode(true);
    stderr.write(`${PASTE_ON}${PROMPT}`);
    stdin.on("data", onData);
    stdin.resume();
    const result = await done;
    if ("cancelled" in result) {
      stderr.write("\r\n");
    }
    return result;
  } finally {
    text = "";
    unlisten();
    restore();
  }
}
