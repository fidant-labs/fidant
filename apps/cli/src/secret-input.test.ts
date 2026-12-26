import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { MAX_TEXT_LENGTH } from "@fidant/transfer/text-secret";
import { ERASE_LINE } from "./name-line.ts";
import {
  DROPPED,
  eraseDrawn,
  fieldPrompt,
  MAX_ECHOED,
  MAX_SECRET_BYTES,
  PROMPT,
  promptSecret,
  promptSecrets,
  QUIET_MS,
  readSecretStream,
  type SecretPromptIo,
  secretFromBytes,
  secretProblem,
  TOO_LONG,
} from "./secret-input.ts";

const bytes = (text: string) => new Uint8Array(Buffer.from(text, "utf8"));

test("a piped secret loses exactly one trailing line break and keeps the rest", () => {
  const cases: [string, string][] = [
    ["hunter2", "hunter2"],
    ["hunter2\n", "hunter2"],
    ["hunter2\r\n", "hunter2"],
    ["hunter2\n\n", "hunter2\n"],
    ["hunter2\r\n\r\n", "hunter2\r\n"],
    ["a\r\nb\r\n", "a\r\nb"],
    ["  spaced  \n", "  spaced  "],
    ["﻿bom", "﻿bom"],
    ["tail\r", "tail\r"],
  ];
  for (const [input, text] of cases) {
    assert.deepEqual(secretFromBytes(bytes(input)), { text }, JSON.stringify(input));
  }
});

test("a piped secret that is only a line break is empty", () => {
  assert.deepEqual(secretFromBytes(bytes("\n")), {
    problem: "Nothing to send: the secret is empty.",
  });
  assert.deepEqual(secretFromBytes(bytes("")), {
    problem: "Nothing to send: the secret is empty.",
  });
});

test("a piped secret must be UTF-8", () => {
  assert.deepEqual(secretFromBytes(new Uint8Array([0x61, 0xff, 0x62])), {
    problem: "The secret isn't UTF-8 text.",
  });
});

test("decoding zeroes the bytes it read", () => {
  const input = bytes("hunter2");
  secretFromBytes(input);
  assert.ok(input.every((byte) => byte === 0));
});

test("a secret has at most 10,000 UTF-16 units, as on the page", () => {
  assert.equal(MAX_TEXT_LENGTH, 10_000);
  assert.equal(secretProblem("a".repeat(10_000)), undefined);
  assert.equal(
    secretProblem("a".repeat(10_001)),
    "10,001 of 10,000 characters. Shorten the secret to share it.",
  );
  // An emoji is two units, so 5,000 fit and 5,001 don't.
  assert.equal(secretProblem("😀".repeat(5_000)), undefined);
  assert.equal(
    secretProblem("😀".repeat(5_001)),
    "10,002 of 10,000 characters. Shorten the secret to share it.",
  );
  assert.deepEqual(secretFromBytes(bytes(`${"a".repeat(10_000)}\n`)), {
    text: "a".repeat(10_000),
  });
});

test("reading a pipe returns every byte up to the cap", async () => {
  const read = await readSecretStream(Readable.from([Buffer.from("ab"), Buffer.from("cd")]));
  assert.equal(Buffer.from(read ?? []).toString(), "abcd");
  const full = await readSecretStream(Readable.from([Buffer.alloc(MAX_SECRET_BYTES, 0x61)]));
  assert.equal(full?.length, MAX_SECRET_BYTES);
});

test("reading a pipe stops once it passes the cap", async () => {
  let pulled = 0;
  async function* endless() {
    while (true) {
      pulled++;
      yield Buffer.alloc(1000, 0x61);
    }
  }
  assert.equal(await readSecretStream(endless(), 4500), undefined);
  assert.equal(pulled, 5);
  assert.equal(TOO_LONG, "More than 10,000 characters. Shorten the secret to share it.");
});

test("reading a pipe zeroes the chunks it copied", async () => {
  const chunk = Buffer.from("hunter2");
  await readSecretStream(Readable.from([chunk]));
  assert.ok(chunk.every((byte) => byte === 0));
});

/** A terminal and a process for promptSecret, recording what the prompt did to them. */
function fakeIo() {
  const stdin = new EventEmitter() as EventEmitter & {
    raw: boolean;
    paused: boolean;
    setRawMode(raw: boolean): void;
    resume(): void;
    pause(): void;
  };
  stdin.raw = false;
  stdin.paused = true;
  stdin.setRawMode = (raw) => {
    stdin.raw = raw;
  };
  stdin.resume = () => {
    stdin.paused = false;
  };
  stdin.pause = () => {
    stdin.paused = true;
  };
  const writes: string[] = [];
  const stderr = { write: (text: string) => writes.push(text) > 0 };
  const events = new EventEmitter();
  const exits: number[] = [];
  /** A timer that runs only when the test says the quiet period has passed. */
  const timers: { id: number; run: () => void; ms: number }[] = [];
  let timerId = 0;
  const scheduler = {
    set: (run: () => void, ms: number) => {
      const id = ++timerId;
      timers.push({ id, run, ms });
      return id;
    },
    clear: (id: unknown) => {
      const at = timers.findIndex((timer) => timer.id === id);
      if (at !== -1) {
        timers.splice(at, 1);
      }
    },
  };
  /** Lets the quiet period after the prompt's end pass. */
  const quiet = () => {
    for (const timer of timers.splice(0)) {
      timer.run();
    }
  };
  const io = {
    stdin,
    stderr,
    events,
    exit: (code: number) => {
      exits.push(code);
    },
    timers: scheduler,
  } as unknown as SecretPromptIo;
  const type = (...chunks: (string | Buffer)[]) => {
    for (const chunk of chunks) {
      stdin.emit("data", typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
    }
  };
  /** Whether the terminal is back as it was: cooked mode, paste mode off, no listener left. */
  const restored = () =>
    !stdin.raw &&
    stdin.paused &&
    stdin.listenerCount("data") === 0 &&
    events.eventNames().length === 0 &&
    writes.at(-1)?.endsWith("\x1b[?2004l") === true;
  return { io, stdin, events, writes, exits, type, restored, quiet, timers };
}

/** The only things the prompt may write: its own fixed text and a refusal's count. */
const ALLOWED = new RegExp(
  [
    "\\x1b\\[\\?2004[hl]",
    PROMPT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    "\\r\\n",
    DROPPED.replace(".", "\\."),
    "Nothing to send: the secret is empty\\.",
    "[\\d,]+ of 10,000 characters\\. Shorten the secret to share it\\.",
    "\\nSomething went wrong while reading the secret\\.\\n",
  ].join("|"),
  "g",
);

/** Asserts that every write the prompt made is fixed text, so none holds the secret. */
function assertNothingShown(writes: readonly string[]) {
  for (const write of writes) {
    assert.equal(write.replace(ALLOWED, ""), "", `the prompt wrote ${JSON.stringify(write)}`);
  }
}

test("the prompt takes typed text up to Enter and echoes none of it", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  assert.ok(fake.stdin.raw);
  assert.equal(fake.writes[0], `\x1b[?2004h${PROMPT}`);
  fake.type("hun", "ter", "2", "\r", "ignored");
  fake.quiet();
  assert.deepEqual(await result, { text: "hunter2" });
  assert.ok(fake.restored());
  assertNothingShown(fake.writes);
});

test("Backspace removes the last character, a whole emoji included", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  fake.type("ab😀", "\x7f", "c\x7f\bz\r");
  fake.quiet();
  assert.deepEqual(await result, { text: "az" });
});

test("escape sequences and control characters are dropped, tab kept", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  fake.type("a\x1b[A\x1b[1;5C\x1bOPb\x01\x15\t\x1bc\x04d\r");
  fake.quiet();
  assert.deepEqual(await result, { text: "ab\tcd" });
});

test("an escape sequence that ends a chunk is dropped whole, and the next chunk is typed", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  fake.type("a\x1b[1;5C", "b\r");
  fake.quiet();
  assert.deepEqual(await result, { text: "ab" });
});

test("a UTF-8 character cut across two chunks is kept whole", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  const euro = Buffer.from("€", "utf8");
  fake.type(euro.subarray(0, 1), euro.subarray(1), "\r");
  fake.quiet();
  assert.deepEqual(await result, { text: "€" });
});

test("a bracketed paste keeps its line breaks as \\n until Enter", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  fake.type("x\x1b[200~line1\r\nline2\rline3\nend\x1b[201~y\r");
  fake.quiet();
  assert.deepEqual(await result, { text: "xline1\nline2\nline3\nendy" });
  assertNothingShown(fake.writes);
});

test("a paste cut across chunks, at a CRLF and inside its end marker, stays whole", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  fake.type("\x1b[20", "0~a\r", "\nb\x1b[2", "01~", "\r");
  fake.quiet();
  assert.deepEqual(await result, { text: "a\nb" });
});

test("without bracketed paste the input ends at the first line break", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  fake.type("first\rsecond\r");
  fake.quiet();
  assert.deepEqual(await result, { text: "first" });
});

test("Ctrl-C cancels and gives the terminal back", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  fake.type("secret", "\x03");
  fake.quiet();
  assert.deepEqual(await result, { cancelled: "ctrl-c" });
  assert.ok(fake.restored());
  assertNothingShown(fake.writes);
});

test("Ctrl-D cancels on an empty input and is dropped otherwise", async () => {
  const empty = fakeIo();
  const cancelled = promptSecret(empty.io);
  empty.type("\x04");
  empty.quiet();
  assert.deepEqual(await cancelled, { cancelled: "eof" });
  assert.ok(empty.restored());

  const typed = fakeIo();
  const result = promptSecret(typed.io);
  typed.type("a\x04b\r");
  typed.quiet();
  assert.deepEqual(await result, { text: "ab" });
});

test("an empty or too long secret is refused and asked for again", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  fake.type("\r");
  const long = "q".repeat(10_001);
  fake.type(`\x1b[200~${long}\x1b[201~`, "\r");
  fake.type("kept\r");
  fake.quiet();
  assert.deepEqual(await result, { text: "kept" });
  const shown = fake.writes.join("");
  assert.ok(shown.includes("Nothing to send: the secret is empty."));
  assert.ok(shown.includes("10,001 of 10,000 characters. Shorten the secret to share it."));
  assert.equal(shown.split(PROMPT).length - 1, 3);
  assertNothingShown(fake.writes);
});

test("a signal gives the terminal back and exits with the shell's code", async () => {
  const fake = fakeIo();
  void promptSecret(fake.io);
  fake.type("secret");
  fake.events.emit("SIGTERM", "SIGTERM");
  assert.deepEqual(fake.exits, [143]);
  assert.ok(!fake.stdin.raw);
  assert.equal(fake.stdin.listenerCount("data"), 0);
  assert.ok(fake.writes.at(-1)?.endsWith("\x1b[?2004l"));
  assertNothingShown(fake.writes);
});

test("a crash gives the terminal back and prints no error message", async () => {
  const fake = fakeIo();
  void promptSecret(fake.io);
  fake.type("secret");
  fake.events.emit("uncaughtException", new Error("boom secret"));
  assert.deepEqual(fake.exits, [1]);
  assert.ok(!fake.stdin.raw);
  assert.ok(fake.writes.at(-1)?.endsWith("\nSomething went wrong while reading the secret.\n"));
  assertNothingShown(fake.writes);
});

test("the terminal is given back when the prompt itself throws", async () => {
  const fake = fakeIo();
  let calls = 0;
  fake.stdin.on = ((event: string, listener: (...args: unknown[]) => void) => {
    calls++;
    if (calls === 1) {
      throw new Error("no terminal");
    }
    return EventEmitter.prototype.on.call(fake.stdin, event, listener);
  }) as typeof fake.stdin.on;
  await assert.rejects(promptSecret(fake.io), /no terminal/);
  assert.ok(!fake.stdin.raw);
  assert.ok(fake.stdin.paused);
  assert.equal(fake.events.eventNames().length, 0);
  assert.ok(fake.writes.at(-1)?.endsWith("\x1b[?2004l"));
});

test("a lone Escape is a key press of its own and swallows nothing after it", async () => {
  const keys = [
    [["\x1b", "O", "s", "l", "o", "\r"], "Oslo"],
    [["a", "\x1b", "[", "\r"], "a"],
    [["a", "\x1b", "\r"], "a"],
    [["\x1b", "x", "\r"], "x"],
  ] as const;
  for (const [chunks, text] of keys) {
    const fake = fakeIo();
    const result = promptSecret(fake.io);
    fake.type(...chunks);
    fake.quiet();
    assert.deepEqual(await result, { text }, JSON.stringify(chunks));
  }
});

test("a key press such as Alt+O or Alt+[ at a chunk's end swallows no later key", async () => {
  const keys = [
    [["\x1bO", "s", "x", "\r"], "sx"],
    [["\x1b[", "1", "2", "a", "b", "\r"], "12ab"],
    [["a\x1bO", "b\r"], "ab"],
  ] as const;
  for (const [chunks, text] of keys) {
    const fake = fakeIo();
    const result = promptSecret(fake.io);
    fake.type(...chunks);
    fake.quiet();
    assert.deepEqual(await result, { text }, JSON.stringify(chunks));
  }
});

test("a paste start cut at any position still starts the paste", async () => {
  const whole = "\x1b[200~line1\rline2\x1b[201~\r";
  for (let at = 1; at < "\x1b[200~".length; at++) {
    const fake = fakeIo();
    const result = promptSecret(fake.io);
    fake.type(whole.slice(0, at), whole.slice(at));
    fake.quiet();
    assert.deepEqual(await result, { text: "line1\nline2" }, `cut at ${at}`);
  }
  const split = fakeIo();
  const result = promptSecret(split.io);
  split.type("\x1b", "[200~line1\rline2\x1b[201~", "\r");
  split.quiet();
  assert.deepEqual(await result, { text: "line1\nline2" });
});

test("Enter and Ctrl-C end a broken escape sequence and are handled as keys", async () => {
  const sent = fakeIo();
  const first = promptSecret(sent.io);
  sent.type("a\x1b[\rb\r");
  sent.quiet();
  assert.deepEqual(await first, { text: "a" });

  const ctrlC = fakeIo();
  const second = promptSecret(ctrlC.io);
  ctrlC.type("a", "\x1b", "\x03");
  ctrlC.quiet();
  assert.deepEqual(await second, { cancelled: "ctrl-c" });

  const split = fakeIo();
  const third = promptSecret(split.io);
  split.type("a\x1b[1;", "\x03");
  split.quiet();
  assert.deepEqual(await third, { cancelled: "ctrl-c" });
});

test("input after Enter, in later reads of one paste, is discarded until a quiet period", async () => {
  const fake = fakeIo();
  let settled = false;
  const result = promptSecret(fake.io).then((value) => {
    settled = true;
    return value;
  });
  fake.type("first\r");
  fake.type("second line", "\r", "third");
  await Promise.resolve();
  assert.ok(!settled);
  // Still raw, still reading, so the tty neither echoes the rest nor keeps it for a reader.
  assert.ok(fake.stdin.raw);
  assert.equal(fake.stdin.listenerCount("data"), 1);
  assert.ok(!fake.restored());
  assert.equal(fake.timers.length, 1);
  assert.equal(fake.timers[0]?.ms, QUIET_MS);
  fake.quiet();
  assert.deepEqual(await result, { text: "first" });
  assert.ok(fake.restored());
  assertNothingShown(fake.writes);
  assert.ok(!fake.writes.join("").includes("second"));
});

test("several secrets each get a numbered prompt, and a late part of a paste isn't the next secret", async () => {
  const fake = fakeIo();
  const result = promptSecrets(2, fake.io);
  const prompts = () => fake.writes.flatMap((write) => /Secret \d of 2/.exec(write) ?? []);
  assert.deepEqual(prompts(), ["Secret 1 of 2"]);
  fake.type("first\r");
  fake.quiet();
  await setImmediate();
  assert.ok(fake.stdin.raw, "the second prompt reads already");
  fake.type("second line of the paste\r");
  assert.deepEqual(prompts(), ["Secret 1 of 2"], "not drawn until the paste is over");
  fake.quiet();
  assert.deepEqual(prompts(), ["Secret 1 of 2", "Secret 2 of 2"]);
  fake.type("second\r");
  fake.quiet();
  assert.deepEqual(await result, { texts: ["first", "second"] });
  assert.ok(fake.restored());
});

test("what comes after a secret's Enter is dropped, and the next secret's prompt says so", async () => {
  // In the same read as Enter, such as a paste the terminal doesn't mark, and right after it.
  for (const [reads, said] of [
    [["line 1\rline 2\r"], true],
    [["first\r", "h"], true],
    [["first\r\n"], false],
    [["first\r", "\n"], false],
    [["first\r"], false],
  ] as const) {
    const fake = fakeIo();
    const result = promptSecrets(2, fake.io);
    fake.type(...reads);
    fake.quiet();
    await setImmediate();
    fake.quiet();
    assert.equal(fake.writes.at(-1)?.startsWith(DROPPED), said, JSON.stringify(reads));
    fake.type("second\r");
    fake.quiet();
    assert.equal(((await result) as { texts: string[] }).texts[1], "second");
  }
});

test("Ctrl-C and Ctrl-D at the second secret's prompt cancel them all", async () => {
  for (const [key, cancelled] of [
    ["\x03", "ctrl-c"],
    ["\x04", "eof"],
  ] as const) {
    const fake = fakeIo();
    const result = promptSecrets(3, fake.io);
    fake.type("first\r");
    fake.quiet();
    await setImmediate();
    fake.quiet();
    fake.type(key);
    fake.quiet();
    assert.deepEqual(await result, { cancelled });
    assert.ok(fake.restored());
    assert.ok(!fake.writes.join("").includes("Secret 3"));
  }
});

test("one secret gets the prompt with no number, drawn at once", async () => {
  const fake = fakeIo();
  const result = promptSecrets(1, fake.io);
  assert.equal(fake.writes[0], `\x1b[?2004h${PROMPT}`);
  fake.type("only\r");
  fake.quiet();
  assert.deepEqual(await result, { texts: ["only"] });
});

test("a cancel waits out the quiet period too, and a signal during it still restores", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  fake.type("x\x03", "rest of a paste");
  assert.ok(fake.stdin.raw);
  fake.quiet();
  assert.deepEqual(await result, { cancelled: "ctrl-c" });
  assert.ok(fake.restored());

  const killed = fakeIo();
  void promptSecret(killed.io);
  killed.type("x\r");
  killed.events.emit("SIGHUP", "SIGHUP");
  assert.deepEqual(killed.exits, [129]);
  assert.ok(killed.restored() || (!killed.stdin.raw && killed.stdin.listenerCount("data") === 0));
  assert.equal(killed.timers.length, 0);
});

test("a field's prompt shows its label, safe to print, and is drawn again after a refusal", async () => {
  const prompt = fieldPrompt("API\x1b[2J key");
  assert.ok(!prompt.includes("\x1b"));
  assert.match(prompt, /^API.* key \(not shown; Enter ends it, paste keeps line breaks\): $/);

  const fake = fakeIo();
  const result = promptSecret({ ...fake.io, prompt });
  assert.equal(fake.writes[0], `\x1b[?2004h${prompt}`);
  fake.type("\r", "hunter2\r");
  fake.quiet();
  assert.deepEqual(await result, { text: "hunter2" });
  const shown = fake.writes.join("");
  assert.equal(shown.split(prompt).length - 1, 2);
  assert.ok(!shown.includes(PROMPT));
  assertNothingShown(fake.writes.map((write) => write.replace(prompt, "")));
});

test("an abort ends the prompt after the quiet period and drops what was typed", async () => {
  const fake = fakeIo();
  const abort = new AbortController();
  const result = promptSecret({ ...fake.io, signal: abort.signal });
  fake.type("half");
  abort.abort();
  // Still raw, so the rest of the typing is never echoed by the tty.
  fake.type(" typed\r");
  assert.ok(fake.stdin.raw);
  assert.equal(fake.timers.length, 1);
  assert.equal(fake.timers[0]?.ms, QUIET_MS);
  fake.quiet();
  assert.deepEqual(await result, { cancelled: "aborted" });
  assert.ok(!fake.stdin.raw);
  assert.equal(fake.stdin.listenerCount("data"), 0);
  assert.equal(fake.events.eventNames().length, 0);
  assertNothingShown(fake.writes);
});

test("a signal aborted before the prompt opens shows no prompt", async () => {
  const fake = fakeIo();
  const result = promptSecret({ ...fake.io, signal: AbortSignal.abort() });
  assert.ok(fake.stdin.raw);
  fake.quiet();
  assert.deepEqual(await result, { cancelled: "aborted" });
  assert.ok(!fake.stdin.raw);
  assert.ok(!fake.writes.join("").includes(PROMPT));
});

test("an abort after Enter keeps the text, and one after the end does nothing", async () => {
  const fake = fakeIo();
  const abort = new AbortController();
  const result = promptSecret({ ...fake.io, signal: abort.signal });
  fake.type("hunter2\r");
  abort.abort();
  fake.quiet();
  assert.deepEqual(await result, { text: "hunter2" });

  const done = fakeIo();
  const late = new AbortController();
  const first = promptSecret({ ...done.io, signal: late.signal });
  done.type("hunter2\r");
  done.quiet();
  await first;
  late.abort();
  assert.equal(done.timers.length, 0);
});

test("with an abort signal the prompt leaves the process's signals to its caller", async () => {
  const fake = fakeIo();
  const result = promptSecret({ ...fake.io, signal: new AbortController().signal });
  for (const name of ["SIGHUP", "SIGINT", "SIGTERM"]) {
    assert.equal(fake.events.listenerCount(name), 0, name);
  }
  // A crash still gives the terminal back.
  assert.equal(fake.events.listenerCount("uncaughtException"), 1);
  fake.type("hunter2\r");
  fake.quiet();
  assert.deepEqual(await result, { text: "hunter2" });
  assert.ok(fake.restored());
});

test("with discardEarly, input before a quiet period is dropped and the prompt is drawn after it", async () => {
  const fake = fakeIo();
  const result = promptSecret({ ...fake.io, discardEarly: true });
  assert.ok(fake.stdin.raw, "raw from the start, so nothing is echoed or kept for a reader");
  assert.deepEqual(fake.writes, []);
  assert.equal(fake.timers[0]?.ms, QUIET_MS);
  fake.type("typed ahead\r");
  fake.type("more");
  // Each read starts the quiet period again.
  assert.equal(fake.timers.length, 1);
  assert.deepEqual(fake.writes, []);
  fake.quiet();
  assert.deepEqual(fake.writes, [`${DROPPED}\r\n\x1b[?2004h${PROMPT}`]);
  fake.type("hunter2\r");
  fake.quiet();
  assert.deepEqual(await result, { text: "hunter2" });
  assert.ok(fake.restored());
  assertNothingShown(fake.writes);
});

test("with discardEarly, a prompt that nothing came before is drawn alone", async () => {
  const fake = fakeIo();
  const result = promptSecret({ ...fake.io, discardEarly: true });
  fake.quiet();
  assert.deepEqual(fake.writes, [`\x1b[?2004h${PROMPT}`]);
  fake.type("hunter2\r");
  fake.quiet();
  assert.deepEqual(await result, { text: "hunter2" });
});

test("with discardEarly, Ctrl-C while input is discarded still cancels, with no prompt drawn", async () => {
  const fake = fakeIo();
  const result = promptSecret({ ...fake.io, discardEarly: true });
  fake.type("typed ahead", "\x03");
  fake.quiet();
  assert.deepEqual(await result, { cancelled: "ctrl-c" });
  assert.ok(fake.restored());
  assert.ok(!fake.writes.join("").includes(PROMPT));
  assert.ok(!fake.writes.join("").includes("\r\n"));
});

test("with discardEarly, an abort while input is discarded ends the prompt with none drawn", async () => {
  const fake = fakeIo();
  const abort = new AbortController();
  const result = promptSecret({ ...fake.io, discardEarly: true, signal: abort.signal });
  fake.type("typed ahead");
  abort.abort();
  assert.equal(fake.timers.length, 1);
  fake.type("more");
  fake.quiet();
  assert.deepEqual(await result, { cancelled: "aborted" });
  assert.ok(fake.restored());
  assert.ok(!fake.writes.join("").includes(PROMPT));
});

test("a secret of digits, spaces and commas is never echoed, with or without a check of the caller's", async () => {
  for (const options of [{}, { check: () => undefined }]) {
    const fake = fakeIo();
    const result = promptSecret({ ...fake.io, ...options });
    fake.type("1", "2, 3", "\x7f", "\x1b[200~4 5\x1b[201~", "\r");
    fake.quiet();
    assert.deepEqual(await result, { text: "12, 4 5" });
    assert.deepEqual(fake.writes, [`\x1b[?2004h${PROMPT}`, "\r\n", "\x1b[?2004l"]);
  }
});

/** An echoing prompt on a terminal `columns` wide, and what it told its caller is typed. */
function echoing(check: (text: string) => string | undefined = () => undefined, columns = 80) {
  const fake = fakeIo();
  const typed: string[] = [];
  const result = promptSecret({
    ...fake.io,
    stderr: { ...fake.io.stderr, columns },
    prompt: "Number: ",
    check,
    echo: (text) => typed.push(text),
  });
  return { ...fake, typed, result };
}

test("with echo, only digits, spaces and commas are taken and shown, a pasted line break as a space", async () => {
  const run = echoing();
  run.type("1", "a", "é", "\t", "\x1b[1;5C", "\x1b[200~, x2\r\n\x1b[2J٣-\x1b[201~", "\r");
  run.quiet();
  assert.deepEqual(await run.result, { text: "1, 2 2" });
  assert.deepEqual(run.writes, ["\x1b[?2004hNumber: ", "1", ", 2 2", "\r\n", "\x1b[?2004l"]);
  assert.deepEqual(run.typed, ["1", "1, 2 2"]);
});

test("with echo, Backspace erases the last character shown and does nothing on an empty input", async () => {
  const run = echoing();
  run.type("\x7f", "\b");
  assert.equal(run.writes.length, 1, "nothing to erase");
  run.type("12", "\x7f", "\x7f", "\x7f", "3\r");
  run.quiet();
  assert.deepEqual(await run.result, { text: "3" });
  assert.deepEqual(run.writes.slice(1, -2), [
    "1",
    "2",
    `${ERASE_LINE}Number: 1`,
    `${ERASE_LINE}Number: `,
    "3",
  ]);
  assert.deepEqual(run.typed, ["1", "12", "1", "", "3"]);
});

test("with echo, Backspace erases every row the entry fills", async () => {
  const run = echoing(undefined, 10);
  run.type("\x1b[200~123\x1b[201~", "\x7f", "\x03");
  run.quiet();
  assert.deepEqual(await run.result, { cancelled: "ctrl-c" });
  assert.equal(run.writes[2], "\x1b[1A\r\x1b[JNumber: 12");
});

test("erasing goes up a row only once the row is more than full", () => {
  assert.equal(eraseDrawn("", 10), ERASE_LINE);
  assert.equal(eraseDrawn("x".repeat(10), 10), ERASE_LINE);
  assert.equal(eraseDrawn("x".repeat(11), 10), "\x1b[1A\r\x1b[J");
  assert.equal(eraseDrawn("x".repeat(21), 10), "\x1b[2A\r\x1b[J");
  // A terminal that doesn't tell its width.
  assert.equal(eraseDrawn("x".repeat(99), 0), ERASE_LINE);
  assert.equal(eraseDrawn("x".repeat(99)), ERASE_LINE);
});

test("a check's refusal is explained and only the prompt drawn again, with an empty input", async () => {
  const run = echoing((text) => (text === "2" ? undefined : "Pick 2."));
  run.type("7\r", "\r", "2\r");
  run.quiet();
  assert.deepEqual(await run.result, { text: "2" });
  assert.deepEqual(run.writes.slice(1, -1), [
    "7",
    "\r\nPick 2.\r\nNumber: ",
    "\r\nPick 2.\r\nNumber: ",
    "2",
    "\r\n",
  ]);
  assert.deepEqual(run.typed, ["7", "", "", "2"], "and nothing once the prompt has ended");
});

test("with echo, an entry stops at MAX_ECHOED characters, typed or pasted", async () => {
  const run = echoing();
  run.type(`\x1b[200~${"1".repeat(MAX_ECHOED - 1)}\x1b[201~`, "23", "\x1b[200~45\x1b[201~", "\r");
  run.quiet();
  const text = `${"1".repeat(MAX_ECHOED - 1)}2`;
  assert.deepEqual(await run.result, { text });
  assert.equal(run.writes.slice(1, -2).join(""), text);
});

test("with echo, a crash says that an answer was read, not a secret", () => {
  const run = echoing();
  run.events.emit("uncaughtException", new Error("boom"));
  assert.deepEqual(run.exits, [1]);
  assert.equal(run.writes.at(-1), "\nSomething went wrong while reading the answer.\n");
});
