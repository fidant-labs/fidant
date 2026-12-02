import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { test } from "node:test";
import { MAX_TEXT_LENGTH } from "@fidant/transfer/text-secret";
import {
  MAX_SECRET_BYTES,
  PROMPT,
  promptSecret,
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
  const io = {
    stdin,
    stderr,
    events,
    exit: (code: number) => {
      exits.push(code);
    },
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
  return { io, stdin, events, writes, exits, type, restored };
}

/** The only things the prompt may write: its own fixed text and a refusal's count. */
const ALLOWED = new RegExp(
  [
    "\\x1b\\[\\?2004[hl]",
    PROMPT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    "\\r\\n",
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
  assert.deepEqual(await result, { text: "hunter2" });
  assert.ok(fake.restored());
  assertNothingShown(fake.writes);
});

test("Backspace removes the last character, a whole emoji included", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  fake.type("ab😀", "\x7f", "c\x7f\bz\r");
  assert.deepEqual(await result, { text: "az" });
});

test("escape sequences and control characters are dropped, tab kept", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  fake.type("a\x1b[A\x1b[1;5C\x1bOPb\x01\x15\t\x1bc\x04d\r");
  assert.deepEqual(await result, { text: "ab\tcd" });
});

test("an escape sequence cut across two chunks is still dropped", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  fake.type("a\x1b", "[1;", "5Cb\r");
  assert.deepEqual(await result, { text: "ab" });
});

test("a UTF-8 character cut across two chunks is kept whole", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  const euro = Buffer.from("€", "utf8");
  fake.type(euro.subarray(0, 1), euro.subarray(1), "\r");
  assert.deepEqual(await result, { text: "€" });
});

test("a bracketed paste keeps its line breaks as \\n until Enter", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  fake.type("x\x1b[200~line1\r\nline2\rline3\nend\x1b[201~y\r");
  assert.deepEqual(await result, { text: "xline1\nline2\nline3\nendy" });
  assertNothingShown(fake.writes);
});

test("a paste cut across chunks, at a CRLF and inside its end marker, stays whole", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  fake.type("\x1b[20", "0~a\r", "\nb\x1b[2", "01~", "\r");
  assert.deepEqual(await result, { text: "a\nb" });
});

test("without bracketed paste the input ends at the first line break", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  fake.type("first\rsecond\r");
  assert.deepEqual(await result, { text: "first" });
});

test("Ctrl-C cancels and gives the terminal back", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  fake.type("secret", "\x03");
  assert.deepEqual(await result, { cancelled: "ctrl-c" });
  assert.ok(fake.restored());
  assertNothingShown(fake.writes);
});

test("Ctrl-D cancels on an empty input and is dropped otherwise", async () => {
  const empty = fakeIo();
  const cancelled = promptSecret(empty.io);
  empty.type("\x04");
  assert.deepEqual(await cancelled, { cancelled: "eof" });
  assert.ok(empty.restored());

  const typed = fakeIo();
  const result = promptSecret(typed.io);
  typed.type("a\x04b\r");
  assert.deepEqual(await result, { text: "ab" });
});

test("an empty or too long secret is refused and asked for again", async () => {
  const fake = fakeIo();
  const result = promptSecret(fake.io);
  fake.type("\r");
  const long = "q".repeat(10_001);
  fake.type(`\x1b[200~${long}\x1b[201~`, "\r");
  fake.type("kept\r");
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
