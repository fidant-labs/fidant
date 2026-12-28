import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { type AddKeysIo, readKeys } from "./add-keys.ts";
import { MAX_NAME } from "./menu-state.ts";
import { drawLine, ERASE_LINE } from "./name-line.ts";

/** A terminal and a process for readKeys, recording what the reader did to them. */
function fakeTerminal() {
  const stdin = new EventEmitter() as EventEmitter & {
    raw: boolean;
    reading: boolean;
    setRawMode(raw: boolean): void;
    resume(): void;
    pause(): void;
  };
  stdin.raw = false;
  stdin.reading = false;
  stdin.setRawMode = (raw) => {
    stdin.raw = raw;
  };
  stdin.resume = () => {
    stdin.reading = true;
  };
  stdin.pause = () => {
    stdin.reading = false;
  };
  const written: string[] = [];
  const stderr = { write: (text: string) => void written.push(text) };
  const events = new EventEmitter();
  const exits: number[] = [];
  const io = {
    stdin,
    stderr,
    events,
    exit: (code: number) => void exits.push(code),
  } as unknown as AddKeysIo;
  const type = (text: string) => stdin.emit("data", Buffer.from(text, "utf8"));
  /** Cooked mode, paused, and no listener of the reader's left. */
  const restored = () =>
    !stdin.raw &&
    !stdin.reading &&
    stdin.listenerCount("data") === 0 &&
    events.listenerCount("uncaughtException") === 0 &&
    events.listenerCount("unhandledRejection") === 0;
  return { io, stdin, written, events, exits, type, restored };
}

/** Starts a reader on a fake terminal; `keep` answers onSubmit. */
function started(keep = (_name: string) => false) {
  const term = fakeTerminal();
  const submitted: string[] = [];
  let quits = 0;
  const reader = readKeys({
    ...term.io,
    onSubmit(name) {
      submitted.push(name);
      return keep(name);
    },
    onQuit() {
      quits++;
    },
  });
  return { ...term, reader, submitted, quits: () => quits };
}

test("+ opens the Name: line, typed characters are echoed, and Enter submits the name", () => {
  const r = started();
  assert.ok(r.stdin.raw && r.stdin.reading, "raw mode, reading");
  r.type("+");
  r.type("Bo");
  assert.deepEqual(r.written, [drawLine(""), drawLine("B"), drawLine("Bo")]);
  r.type("\r");
  assert.deepEqual(r.submitted, ["Bo"]);
  assert.equal(r.written.at(-1), ERASE_LINE, "the line is erased before onSubmit");
  r.reader.stop();
  assert.ok(r.restored());
});

test("Esc cancels and erases the line; Backspace removes one code point (AC 4)", () => {
  const r = started();
  r.type("+B🔑");
  r.type("\x7f");
  assert.equal(r.written.at(-1), drawLine("B"));
  r.type("\x1b");
  assert.equal(r.written.at(-1), ERASE_LINE);
  r.type("\r");
  assert.deepEqual(r.submitted, [], "Enter on a closed line adds nobody");
  r.reader.stop();
});

test("Tab, an arrow, other control or format characters and a 41st code point never enter the name (AC 6)", () => {
  const r = started();
  r.type(`+\tB\x1b[C‎o\x01${"x".repeat(MAX_NAME)}`);
  r.type("\r");
  assert.deepEqual(r.submitted, [`Bo${"x".repeat(MAX_NAME - 2)}`]);
  r.reader.stop();
});

test("a pasted name with a line break submits it, and + inside the line is part of the name", () => {
  const r = started();
  r.type("+C++ box\n");
  assert.deepEqual(r.submitted, ["C++ box"]);
  r.reader.stop();
});

test("a character split across two reads is typed once, whole", () => {
  const r = started();
  const bytes = Buffer.from("+å", "utf8");
  r.stdin.emit("data", bytes.subarray(0, 2));
  r.stdin.emit("data", bytes.subarray(2));
  r.type("\r");
  assert.deepEqual(r.submitted, ["å"]);
  r.reader.stop();
});

test("Enter on a blank name closes the line without submitting (AC 8)", () => {
  const r = started();
  r.type("+   \r");
  assert.deepEqual(r.submitted, []);
  assert.equal(r.written.at(-1), ERASE_LINE);
  r.reader.stop();
});

test("onSubmit answering true opens the line again with what was typed", () => {
  const r = started(() => true);
  r.type("+ Bo \r");
  assert.deepEqual(r.submitted, ["Bo"]);
  assert.deepEqual(r.written.slice(-2), [ERASE_LINE, drawLine(" Bo ")]);
  r.type("x\r");
  assert.deepEqual(r.submitted, ["Bo", "Bo x"]);
  r.reader.stop();
});

test("a line logged while the Name: line is open goes above it, and the line is drawn again (AC 10)", () => {
  const r = started();
  r.reader.log("Anna: opened the link. Connecting…");
  assert.deepEqual(r.written, ["Anna: opened the link. Connecting…\n"], "closed: written plainly");
  r.type("+Bo");
  r.written.length = 0;
  r.reader.log("Anna: Sent 5 B of 5 B (100%) \x1b[31m");
  assert.deepEqual(r.written, [
    `${ERASE_LINE}Anna: Sent 5 B of 5 B (100%) ?[31m\n`,
    drawLine("Bo"),
  ]);
  r.reader.stop();
  r.written.length = 0;
  r.reader.log("after");
  assert.deepEqual(r.written, ["after\n"], "after stop: written plainly");
});

for (const open of [false, true]) {
  test(`Ctrl-C restores the terminal, then quits, the line ${open ? "open" : "closed"} (AC 5)`, () => {
    const r = started();
    if (open) {
      r.type("+Bo");
    }
    r.written.length = 0;
    // The keys after it in the same read are dropped.
    r.type("\x03+Cy\r");
    assert.equal(r.quits(), 1);
    assert.ok(r.restored());
    assert.deepEqual(r.written, open ? [ERASE_LINE] : []);
    assert.deepEqual(r.submitted, []);
    assert.equal(r.reader.stop(), false, "already stopped");
  });
}

test("stop runs once, erases an open line and says it was open", () => {
  const r = started();
  r.type("+Bo");
  let raws = 0;
  r.stdin.setRawMode = () => {
    raws++;
    throw new Error("terminal gone");
  };
  assert.equal(r.reader.stop(), true);
  assert.equal(r.written.at(-1), ERASE_LINE);
  assert.equal(r.reader.stop(), false);
  assert.equal(raws, 1, "raw mode given back once, a throw tolerated");
  assert.ok(!r.stdin.reading);
  assert.equal(r.stdin.listenerCount("data"), 0);
  r.type("+Cy\r");
  assert.deepEqual(r.submitted, [], "no key is read after stop");
});

for (const event of ["uncaughtException", "unhandledRejection"]) {
  test(`${event} while keys are read restores the terminal, prints the reason and exits 1 (AC 14)`, () => {
    const r = started();
    r.type("+Bo");
    r.written.length = 0;
    r.events.emit(event, new Error("boom \x07"));
    assert.ok(r.restored());
    assert.deepEqual(r.written, [ERASE_LINE, "boom ?\n"]);
    assert.deepEqual(r.exits, [1]);
  });
}

for (const event of ["end", "error"]) {
  test(`a terminal that goes away (${event}) costs only +, not the run`, () => {
    const r = started();
    r.type("+Bo");
    r.stdin.emit(event, new Error("read EIO"));
    assert.ok(r.restored());
    assert.deepEqual(r.exits, []);
    r.reader.log("Sent.");
    assert.equal(r.written.at(-1), "Sent.\n");
  });
}

test("a reader that can't take the terminal gives everything back and throws", () => {
  const term = fakeTerminal();
  term.stdin.resume = () => {
    throw new Error("no tty");
  };
  assert.throws(() => readKeys({ ...term.io, onSubmit: () => false, onQuit() {} }), /no tty/);
  assert.ok(term.restored());
});
