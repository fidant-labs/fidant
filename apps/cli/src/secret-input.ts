// Reads the secret text that `fidant --secret` sends (FID-536): from a pipe, read to its end,
// or from a hidden prompt on the terminal. Never from an argument, which would land in the
// shell's history and the process list. Nothing written here ever holds a character of the
// secret: the prompt echoes nothing, and a refusal names at most the secret's length. The same
// prompt takes the numbers that answer a choice field (pick.ts, 0130): only with `echo` does it
// show what is typed, and then it takes nothing but digits, spaces and commas.

import { MAX_TEXT_LENGTH } from "@fidant/transfer/text-secret";
import { ERASE_LINE } from "./name-line.ts";
import { printable } from "./printable.ts";
import { rawTerminal } from "./raw-terminal.ts";
import { secretNames } from "./send-words.ts";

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

/** The prompt for the text of one field of a request, under the label its requester wrote. */
export const fieldPrompt = (label: string) =>
  `${printable(label)} (not shown; Enter ends it, paste keeps line breaks): `;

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
  stderr: {
    write(text: string): unknown;
    /** The terminal's width, read only with `echo`: what is typed may go on over several rows. */
    readonly columns?: number | undefined;
  };
  /** Where the signal and crash handlers go. */
  events: Pick<NodeJS.Process, "on" | "once" | "off">;
  exit(code: number): void;
  /** The timer the quiet period after the input's end runs on. */
  timers: {
    set(run: () => void, ms: number): unknown;
    clear(timer: unknown): void;
  };
  /** What the prompt says, PROMPT by default; drawn again after a refusal. */
  prompt: string;
  /**
   * Ends the prompt when it aborts. The caller then handles the process's signals, and the
   * prompt installs no handler for them.
   */
  signal: AbortSignal;
  /**
   * Reads and drops input in raw mode, with the prompt not yet drawn, until QUIET_MS passes
   * without any, and draws it then. For a prompt that opens when the person isn't looking for it,
   * such as one that waits for the requester's form: keys typed before it are not its answer.
   * Ctrl-C and an abort still end it.
   */
  discardEarly: boolean;
  /** Input was dropped before this prompt already, so it says so when it is drawn. */
  droppedBefore: boolean;
  /** Called when input that came after the end is dropped, the rest of a line break aside. */
  onDropped(): void;
  /** Why what was typed is refused, or undefined when it is taken. secretProblem by default. */
  check(text: string): string | undefined;
  /**
   * Shows what is typed, and takes only digits, spaces and commas, at most MAX_ECHOED of them.
   * Never for a secret: without it nothing typed is shown. Called with all that is typed so far
   * after each change, so that a caller who writes a line above the open prompt can draw both
   * again (eraseDrawn).
   */
  echo(typed: string): void;
};

/** The most characters taken with `echo`. All 50 options' numbers (MAX_OPTIONS) take 140. */
export const MAX_ECHOED = 200;

/**
 * Erases `drawn`, a prompt and what is typed after it, from its first row on, with the cursor at
 * its end. Counts a column per character, so the rows are right only for such text.
 */
export function eraseDrawn(drawn: string, columns?: number): string {
  // A full row leaves the cursor on it until the next character.
  const rows = columns ? Math.ceil(drawn.length / columns) - 1 : 0;
  return rows > 0 ? `\x1b[${rows}A\r\x1b[J` : ERASE_LINE;
}

export type PromptResult = { text: string } | { cancelled: "ctrl-c" | "eof" | "aborted" };

/** Exit codes after a signal, as a shell reports them: 128 and the signal's number. */
const SIGNAL_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 } as const;

/**
 * How long the prompt keeps reading and discarding input after Enter or a cancel. A terminal
 * without bracketed paste delivers a long paste in several reads; the ones after the first
 * line break would otherwise wait in the tty for the menu, or the shell, to read them.
 */
export const QUIET_MS = 100;
export const DROPPED = "What was typed or pasted before this prompt was dropped.";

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
 * Asks for the secret on the terminal, with nothing drawn while typing, unless `echo` is given.
 * Enter ends the input, except inside a bracketed paste, whose line breaks are kept as "\n";
 * Backspace removes the last character; Ctrl-C cancels, and so does Ctrl-D on an empty
 * input, and an abort of `signal`. Escape sequences and other control characters are dropped.
 * A refused secret is asked for again. The terminal is given back as it was however the
 * prompt ends.
 */
export async function promptSecret(io: Partial<SecretPromptIo> = {}): Promise<PromptResult> {
  const {
    stdin = process.stdin,
    stderr = process.stderr,
    events = process,
    exit = (code: number) => process.exit(code),
    timers = {
      set: (run: () => void, ms: number): unknown => setTimeout(run, ms),
      clear: (timer: unknown) => clearTimeout(timer as NodeJS.Timeout),
    },
    prompt = PROMPT,
    signal: abort,
    discardEarly = false,
    droppedBefore = false,
    onDropped,
    check = secretProblem,
    echo,
  } = io;
  let text = "";
  let pasting = false;
  /**
   * The end of the last chunk that the next chunk may finish: inside a paste, a cut-off end
   * marker or a "\r" whose "\n" is to come; outside one, a cut-off PASTE_START.
   */
  let carry = "";
  let settle: (result: PromptResult) => void = () => {};
  const done = new Promise<PromptResult>((resolve) => {
    settle = resolve;
  });

  const add = (chars: string) => {
    if (!echo) {
      text += chars;
      return;
    }
    // A pasted line break separates two numbers: dropped, "1" and "3" would be a 13.
    const taken = chars
      .replace(/\n/g, " ")
      .replace(/[^0-9 ,]/g, "")
      .slice(0, MAX_ECHOED - text.length);
    if (taken !== "") {
      text += taken;
      stderr.write(taken);
      echo(text);
    }
  };

  const submit = () => {
    const problem = check(text);
    text = "";
    if (problem) {
      stderr.write(`\r\n${problem}\r\n${prompt}`);
      echo?.(text);
      return false;
    }
    stderr.write("\r\n");
    return true;
  };

  const afterEnd = (input: string) => {
    if (input !== "" && input !== "\n") {
      onDropped?.();
    }
  };

  /** Handles one chunk of input. Returns once the input has ended. */
  const take = (input: string): PromptResult | undefined => {
    let rest = input;
    if (pasting) {
      rest = carry + input;
    } else if (carry !== "" && (carry + input).startsWith(PASTE_START)) {
      rest = carry + input;
    } else if (carry !== "" && cutOff(carry + input, PASTE_START)) {
      rest = carry + input;
    }
    // Outside a paste a carry that the input doesn't continue into PASTE_START was a key
    // press, such as Alt+O; it is dropped and the input is handled from its start.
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
        add(pasted.replace(/\r\n?/g, "\n"));
        continue;
      }
      if (rest.startsWith(PASTE_START)) {
        pasting = true;
        rest = rest.slice(PASTE_START.length);
      } else if (rest.startsWith("\r") || rest.startsWith("\n")) {
        // The input ends here; whatever follows in this chunk is dropped.
        const value = text;
        if (submit()) {
          afterEnd(rest.replace(/^\r\n?|^\n/, ""));
          return { text: value };
        }
        rest = "";
      } else if (rest.startsWith("\x7f") || rest.startsWith("\b")) {
        const before = text;
        const chars = Array.from(text);
        chars.pop();
        text = chars.join("");
        if (echo && before !== "") {
          // Drawn again whole: a "\b" doesn't go back to the row above.
          stderr.write(`${eraseDrawn(prompt + before, stderr.columns)}${prompt}${text}`);
          echo(text);
        }
        rest = rest.slice(1);
      } else if (rest.startsWith("\x03")) {
        return { cancelled: "ctrl-c" };
      } else if (rest.startsWith("\x04")) {
        if (text.length === 0) {
          return { cancelled: "eof" };
        }
        rest = rest.slice(1);
      } else if (cutOff(rest, PASTE_START)) {
        // Only the paste markers, which wrap long data, are split across reads; keep back
        // what may be the start of one, a lone Escape included.
        carry = rest;
        rest = "";
      } else if (rest.startsWith("\x1b[") || rest.startsWith("\x1bO")) {
        // An escape sequence (arrows, function keys): skip it whole. It ends at a final
        // byte (0x40-0x7E) and holds only parameter and intermediate bytes (0x20-0x3F)
        // before that; any other byte, Enter and Ctrl-C included, ends it as broken and is
        // handled as a key. Terminals write a whole sequence at once, so one that is cut
        // off at a chunk's end was a key press such as Alt+O: it is dropped, not carried.
        let at = 2;
        while (at < rest.length && rest.charCodeAt(at) >= 0x20 && rest.charCodeAt(at) <= 0x3f) {
          at++;
        }
        if (at === rest.length) {
          rest = "";
        } else if (rest.charCodeAt(at) <= 0x7e && rest.charCodeAt(at) >= 0x40) {
          rest = rest.slice(at + 1);
        } else {
          rest = rest.slice(at);
        }
      } else {
        const char = String.fromCodePoint(rest.codePointAt(0) as number);
        if (!control(char)) {
          add(char);
        }
        rest = rest.slice(char.length);
      }
    }
    return undefined;
  };

  let ended = false;
  let quiet: unknown;
  /** Waits for QUIET_MS without input, then lets the prompt end. */
  const wait = (result: PromptResult) => {
    if (quiet !== undefined) {
      timers.clear(quiet);
    }
    quiet = timers.set(() => {
      quiet = undefined;
      settle(result);
    }, QUIET_MS);
  };
  let result: PromptResult | undefined;
  let drawn = false;
  let dropped = droppedBefore;
  const draw = () => {
    drawn = true;
    stderr.write(`${dropped ? `${DROPPED}\r\n` : ""}${PASTE_ON}${prompt}`);
  };
  /** Draws the prompt once QUIET_MS has passed without input. */
  const drawWhenQuiet = () => {
    if (quiet !== undefined) {
      timers.clear(quiet);
    }
    quiet = timers.set(() => {
      quiet = undefined;
      draw();
    }, QUIET_MS);
  };
  const onText = (input: string) => {
    if (!drawn && !ended) {
      // Before the prompt: dropped, never looked at, but for Ctrl-C.
      dropped = true;
      if (input.includes("\x03")) {
        ended = true;
        result = { cancelled: "ctrl-c" };
        wait(result);
      } else {
        drawWhenQuiet();
      }
      return;
    }
    if (ended) {
      // After the end, in raw mode still, input is decoded and dropped, never looked at, until
      // none has come for QUIET_MS; an empty read, such as one that ends mid-character, counts
      // too. It never reaches the tty's echo or a later reader.
      wait(result as PromptResult);
      afterEnd(input);
      return;
    }
    const taken = take(input);
    if (taken) {
      ended = true;
      result = taken;
      wait(taken);
    }
  };

  // Through the quiet period, as a cancel: what is still being typed never reaches the tty's echo.
  const onAbort = () => {
    if (!ended) {
      ended = true;
      result = { cancelled: "aborted" };
      wait(result);
    }
  };

  const signals = abort ? [] : Object.keys(SIGNAL_CODES);
  const unlisten = () => {
    abort?.removeEventListener("abort", onAbort);
    for (const signal of signals) {
      events.off(signal, onSignal);
    }
  };
  const end = (code: number, crashed: boolean) => {
    try {
      unlisten();
      terminal.release();
    } finally {
      if (crashed) {
        // Not the error's message, which nothing here can promise holds none of the secret.
        stderr.write(`\nSomething went wrong while reading the ${echo ? "answer" : "secret"}.\n`);
      }
      exit(code);
    }
  };
  // A signal would otherwise leave the terminal in raw mode with echo off. In raw mode ctrl-c
  // arrives as a key, but `kill -INT` still sends SIGINT.
  const onSignal = (signal: NodeJS.Signals) =>
    end(SIGNAL_CODES[signal as keyof typeof SIGNAL_CODES] ?? 1, false);

  // Raw mode is on before the prompt shows. A failed setup gives everything back and throws,
  // before any signal handler is installed.
  const terminal = rawTerminal({
    stdin,
    events,
    onText,
    onRestore: () => {
      if (quiet !== undefined) {
        timers.clear(quiet);
        quiet = undefined;
      }
      stderr.write(PASTE_OFF);
    },
    // The error is ignored: nothing here can promise its message holds none of the secret.
    onCrash: () => end(1, true),
  });
  try {
    for (const signal of signals) {
      events.once(signal, onSignal);
    }
    if (abort?.aborted) {
      onAbort();
    } else {
      abort?.addEventListener("abort", onAbort);
      if (discardEarly) {
        drawWhenQuiet();
      } else {
        draw();
      }
    }
    const final = await done;
    if (drawn && "cancelled" in final) {
      stderr.write("\r\n");
    }
    return final;
  } finally {
    text = "";
    unlisten();
    terminal.release();
  }
}

/** Asks for `count` secrets in order, each at a prompt of its own; a cancelled one ends them all. */
export async function promptSecrets(
  count: number,
  io: Partial<SecretPromptIo> = {},
): Promise<{ texts: string[] } | Exclude<PromptResult, { text: string }>> {
  const texts: string[] = [];
  let dropped = false;
  for (const name of secretNames(count)) {
    const droppedBefore = dropped;
    dropped = false;
    const result = await promptSecret({
      ...io,
      prompt: count > 1 ? fieldPrompt(`${name} of ${count}`) : PROMPT,
      // A late part of the paste before it is not this secret.
      discardEarly: texts.length > 0,
      droppedBefore,
      onDropped: () => {
        dropped = true;
      },
    });
    if ("cancelled" in result) {
      return result;
    }
    texts.push(result.text);
  }
  return { texts };
}
