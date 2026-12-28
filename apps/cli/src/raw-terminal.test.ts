import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { type RawTerminalOptions, rawTerminal } from "./raw-terminal.ts";

/** A terminal and a process for rawTerminal, recording what the helper did to them. */
function fakeTerminal() {
  const stdin = new EventEmitter() as EventEmitter & {
    raw: boolean;
    reading: boolean;
    rawCalls: boolean[];
    setRawMode(raw: boolean): void;
    resume(): void;
    pause(): void;
  };
  stdin.raw = false;
  stdin.reading = false;
  stdin.rawCalls = [];
  stdin.setRawMode = (raw) => {
    stdin.rawCalls.push(raw);
    stdin.raw = raw;
  };
  stdin.resume = () => {
    stdin.reading = true;
  };
  stdin.pause = () => {
    stdin.reading = false;
  };
  const events = new EventEmitter();
  const texts: string[] = [];
  const calls: string[] = [];
  const crashes: unknown[] = [];
  const options = {
    stdin,
    events,
    onText: (text: string) => void texts.push(text),
    onRestore: () => {
      calls.push(`restore raw=${stdin.raw} reading=${stdin.reading}`);
    },
    onCrash: (error: unknown) => {
      calls.push("crash");
      crashes.push(error);
    },
  } as unknown as RawTerminalOptions;
  const crashListeners = () =>
    events.listenerCount("uncaughtException") + events.listenerCount("unhandledRejection");
  return { stdin, events, texts, calls, crashes, options, crashListeners };
}

test("start turns raw mode on and resumes; a split character arrives whole, a string as is", () => {
  const t = fakeTerminal();
  const terminal = rawTerminal(t.options);
  assert.ok(t.stdin.raw && t.stdin.reading);
  const bytes = Buffer.from("å", "utf8");
  t.stdin.emit("data", bytes.subarray(0, 1));
  t.stdin.emit("data", bytes.subarray(1));
  t.stdin.emit("data", "x");
  assert.deepEqual(t.texts, ["", "å", "x"], "the first half alone decodes to nothing");
  terminal.release();
});

test("restore() runs once, and a failing setRawMode(false) still pauses and runs onRestore", () => {
  const t = fakeTerminal();
  const terminal = rawTerminal(t.options);
  t.stdin.setRawMode = (raw) => {
    t.stdin.rawCalls.push(raw);
    throw new Error("no terminal");
  };
  terminal.restore();
  terminal.restore();
  assert.deepEqual(t.stdin.rawCalls, [true, false], "setRawMode(false) once");
  assert.equal(t.stdin.reading, false);
  assert.equal(t.calls.length, 1, "onRestore once");
  assert.equal(t.stdin.listenerCount("data"), 0);
  t.stdin.emit("data", "late");
  assert.deepEqual(t.texts, []);
  terminal.release();
});

test("the crash handlers stay after restore() and go with release()", () => {
  const t = fakeTerminal();
  const terminal = rawTerminal(t.options);
  terminal.restore();
  assert.equal(t.crashListeners(), 2);
  terminal.release();
  assert.equal(t.crashListeners(), 0);
  terminal.release();
  assert.equal(t.calls.length, 1, "release after restore runs onRestore no more");
});

for (const event of ["uncaughtException", "unhandledRejection"]) {
  test(`${event} restores the terminal before onCrash gets the error`, () => {
    const t = fakeTerminal();
    const terminal = rawTerminal(t.options);
    const error = new Error("boom");
    t.events.emit(event, error);
    assert.deepEqual(t.calls, ["restore raw=false reading=false", "crash"]);
    assert.deepEqual(t.crashes, [error]);
    assert.equal(t.stdin.listenerCount("data"), 0);
    terminal.release();
  });

  test(`a second ${event} before release() still reaches the helper`, () => {
    const t = fakeTerminal();
    const terminal = rawTerminal(t.options);
    t.events.emit(event, new Error("one"));
    assert.equal(t.events.listenerCount(event), 1);
    t.events.emit(event, new Error("two"));
    assert.equal(t.crashes.length, 2);
    assert.equal(t.calls.filter((c) => c.startsWith("restore")).length, 1);
    terminal.release();
  });
}

for (const [event, error] of [
  ["end", undefined],
  ["error", new Error("read EIO")],
] as const) {
  test(`a terminal that goes away (${event}) is a crash, or onGone's when it is given`, () => {
    const t = fakeTerminal();
    rawTerminal(t.options).release();
    assert.equal(t.stdin.listenerCount("end"), 0);
    const terminal = rawTerminal(t.options);
    t.calls.length = 0;
    t.stdin.emit(event, error);
    assert.deepEqual(t.calls, ["restore raw=false reading=false", "crash"]);
    assert.match(String(t.crashes[0]), /terminal is gone|EIO/);
    terminal.release();

    t.calls.length = 0;
    const other = rawTerminal({ ...t.options, onGone: () => void t.calls.push("gone") });
    t.stdin.emit(event, error);
    assert.deepEqual(t.calls, ["restore raw=false reading=false", "gone"]);
    other.release();
  });
}

test("a throw from onCrash reaches the emitter after the terminal is restored", () => {
  const t = fakeTerminal();
  rawTerminal({
    ...t.options,
    onCrash: () => {
      throw new Error("exit failed");
    },
  });
  assert.throws(() => t.events.emit("uncaughtException", new Error("boom")), /exit failed/);
  assert.equal(t.stdin.raw, false);
  assert.equal(t.stdin.reading, false);
  assert.deepEqual(t.calls, ["restore raw=false reading=false"]);
});

for (const step of ["setRawMode", "on", "resume"] as const) {
  test(`a failing ${step} at start gives everything back and rethrows`, () => {
    const t = fakeTerminal();
    const original = t.stdin[step].bind(t.stdin) as (...args: unknown[]) => unknown;
    const failing = (...args: unknown[]) => {
      if (step !== "setRawMode" || args[0] === true) {
        throw new Error(`${step} failed`);
      }
      return original(...args);
    };
    (t.stdin as unknown as Record<string, unknown>)[step] = failing;
    assert.throws(() => rawTerminal(t.options), new RegExp(`${step} failed`));
    assert.equal(t.stdin.raw, false);
    assert.equal(t.stdin.reading, false);
    assert.equal(t.stdin.listenerCount("data"), 0);
    assert.equal(t.crashListeners(), 0);
    assert.equal(t.calls.length, 1, "onRestore ran");
  });
}
