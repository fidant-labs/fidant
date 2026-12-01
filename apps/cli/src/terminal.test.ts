import assert from "node:assert/strict";
import { test } from "node:test";
import { enterScreen } from "./terminal.ts";

function fakes() {
  const raw: boolean[] = [];
  const written: string[] = [];
  return {
    raw,
    written,
    stdin: { setRawMode: (on: boolean) => raw.push(on) },
    stdout: { write: (text: string) => written.push(text) },
  };
}

const LEAVE = "\x1b[?25h\x1b[?1049l";

test("enterScreen enters the alternate screen in raw mode", () => {
  const { raw, written, stdin, stdout } = fakes();
  const restore = enterScreen(stdin, stdout);
  assert.deepEqual(written, ["\x1b[?1049h\x1b[?25l"]);
  assert.deepEqual(raw, [true]);
  restore();
});

test("an uncaught error restores the terminal once, and restore() then does nothing", () => {
  const before = process.listenerCount("uncaughtExceptionMonitor");
  const { raw, written, stdin, stdout } = fakes();
  const restore = enterScreen(stdin, stdout);
  assert.equal(process.listenerCount("uncaughtExceptionMonitor"), before + 1);
  written.length = 0;
  raw.length = 0;

  process.emit("uncaughtExceptionMonitor", new Error("boom"), "uncaughtException");
  assert.deepEqual(written, [LEAVE]);
  assert.deepEqual(raw, [false]);
  assert.equal(process.listenerCount("uncaughtExceptionMonitor"), before);

  restore();
  process.emit("uncaughtExceptionMonitor", new Error("again"), "uncaughtException");
  assert.deepEqual(written, [LEAVE]);
  assert.deepEqual(raw, [false]);
});

test("restore() leaves the screen once and unhooks the error monitor", () => {
  const before = process.listenerCount("uncaughtExceptionMonitor");
  const { raw, written, stdin, stdout } = fakes();
  const restore = enterScreen(stdin, stdout);
  written.length = 0;
  raw.length = 0;
  restore();
  restore();
  assert.deepEqual(written, [LEAVE]);
  assert.deepEqual(raw, [false]);
  assert.equal(process.listenerCount("uncaughtExceptionMonitor"), before);
});
