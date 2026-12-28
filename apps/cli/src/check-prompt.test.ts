import assert from "node:assert/strict";
import { EventEmitter, getEventListeners } from "node:events";
import { type TestContext, test } from "node:test";
import { askKey, type CheckPromptOptions } from "./check-prompt.ts";

const SHOWN = "First line\nSecond line\n";
const QUESTION = "Press y for yes, n for no.\n";

/** A terminal and a process for askKey, recording what the prompt did to them. */
function fakeTerminal(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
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
  const events = new EventEmitter();
  const abort = new AbortController();
  /** What ended the run instead of an answer, and whether the terminal was back by then. */
  const ends: string[] = [];
  const restored = () =>
    !stdin.raw &&
    !stdin.reading &&
    stdin.listenerCount("data") === 0 &&
    events.listenerCount("uncaughtException") === 0 &&
    events.listenerCount("unhandledRejection") === 0 &&
    getEventListeners(abort.signal, "abort").length === 0;
  const end = (what: string) => ends.push(`${what} restored=${restored()}`);
  const options = {
    stdin,
    stderr: { write: (text: string) => void written.push(text) },
    events,
    exit: (code: number) => end(`exit ${code}`),
    onQuit: () => end("quit"),
    onUnreadable: () => end("unreadable"),
  } as unknown as CheckPromptOptions;
  /** Asks, and keeps the answer in `answers` once it comes. */
  const answers: boolean[] = [];
  const ask = () => {
    const asked = askKey(SHOWN.trimEnd(), QUESTION.trimEnd(), abort.signal, options);
    void asked.then((answer) => answers.push(answer));
    return asked;
  };
  const type = (text: string) => stdin.emit("data", Buffer.from(text, "utf8"));
  /** One real turn of the event loop: the prompt's setImmediate and a settled answer. */
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
  const tick = async (ms: number) => {
    t.mock.timers.tick(ms);
    await turn();
  };
  return { stdin, written, events, abort, ends, restored, answers, ask, type, tick, turn };
}

for (const [key, answer] of [
  ["y", true],
  ["n", false],
] as const) {
  test(`${key} answers ${answer} and gives the terminal back`, async (t) => {
    const term = fakeTerminal(t);
    const asked = term.ask();
    assert.ok(term.stdin.raw && term.stdin.reading, "raw mode, reading");
    assert.deepEqual(term.written, [SHOWN], "the text shows at once, the question later");
    await term.tick(500);
    assert.deepEqual(term.written, [SHOWN, QUESTION]);
    term.type(key);
    assert.ok(term.restored());
    assert.equal(await asked, answer);
    assert.deepEqual(term.ends, []);
  });
}

test("a key within 500 ms of the text answers nothing, alone or in a longer read", async (t) => {
  const term = fakeTerminal(t);
  const asked = term.ask();
  term.type("y");
  term.type("ls\ny\n");
  await term.tick(499);
  term.type("n");
  term.type("y");
  assert.deepEqual(term.written, [SHOWN], "no question yet");
  await term.tick(1);
  await term.turn();
  assert.deepEqual(term.answers, []);
  assert.ok(term.stdin.raw, "still asking");
  term.type("y");
  assert.equal(await asked, true);
});

test("a key that was waiting in the terminal when the 500 ms ended answers nothing", async (t) => {
  const term = fakeTerminal(t);
  const asked = term.ask();
  // After a stall Node runs the due timer first, and only then reads stdin.
  t.mock.timers.tick(500);
  term.type("y");
  await term.turn();
  assert.deepEqual(term.answers, []);
  assert.deepEqual(term.written, [SHOWN, QUESTION]);
  term.type("y");
  assert.equal(await asked, true);
});

test("only a read that is exactly y or n answers", async (t) => {
  const term = fakeTerminal(t);
  const asked = term.ask();
  await term.tick(500);
  // Pastes, other keys, Ctrl-D and Ctrl-Z.
  for (const text of ["yes", "y\r", "yn", " y", "Y", "\r", "\x1b", "\x1by", "\x04", "\x1a", "å"]) {
    term.type(text);
  }
  await term.turn();
  assert.deepEqual(term.answers, []);
  assert.deepEqual(term.written, [SHOWN, QUESTION], "nothing is echoed");
  term.type("n");
  assert.equal(await asked, false);
});

for (const [when, ms, text] of [
  ["within the 500 ms", 100, "\x03"],
  ["at the question", 500, "\x03"],
  ["in a longer read", 100, "ls\x03y"],
] as const) {
  test(`Ctrl-C ${when} gives the terminal back, then quits`, async (t) => {
    const term = fakeTerminal(t);
    const asked = term.ask();
    await term.tick(ms);
    term.type(text);
    assert.deepEqual(term.ends, ["quit restored=true"]);
    assert.equal(await asked, false);
    const { length } = term.written;
    await term.tick(1000);
    assert.equal(term.written.length, length, "no question after the end");
  });
}

for (const [when, ms, turns] of [
  ["within the 500 ms", 100, 1],
  ["as the 500 ms end", 500, 0],
  ["at the question", 500, 1],
] as const) {
  test(`an abort ${when} gives the terminal back at once and answers false`, async (t) => {
    const term = fakeTerminal(t);
    const asked = term.ask();
    t.mock.timers.tick(ms);
    if (turns) {
      await term.turn();
    }
    const { length } = term.written;
    term.abort.abort();
    assert.ok(term.restored());
    term.type("y");
    await term.tick(1000);
    assert.equal(await asked, false);
    assert.equal(term.written.length, length, "no question after the end");
    assert.deepEqual(term.ends, []);
  });
}

test("a signal that already aborted leaves the terminal alone", async (t) => {
  const term = fakeTerminal(t);
  const raws: boolean[] = [];
  term.stdin.setRawMode = (raw) => void raws.push(raw);
  term.abort.abort();
  const asked = term.ask();
  assert.deepEqual(raws, []);
  assert.deepEqual(term.written, []);
  assert.equal(await asked, false);
  assert.ok(term.restored());
});

test("a terminal that can't be read shows no text and says so once everything is back", async (t) => {
  const term = fakeTerminal(t);
  term.stdin.resume = () => {
    throw new Error("no tty");
  };
  assert.equal(await term.ask(), false);
  assert.deepEqual(term.ends, ["unreadable restored=true"]);
  await term.tick(1000);
  assert.deepEqual(term.written, []);
});

for (const event of ["uncaughtException", "unhandledRejection"]) {
  test(`${event} while asking restores the terminal, prints the reason and exits 1`, async (t) => {
    const term = fakeTerminal(t);
    void term.ask();
    term.events.emit(event, new Error("boom \x07"));
    assert.deepEqual(term.ends, ["exit 1 restored=true"]);
    await term.tick(1000);
    assert.deepEqual(term.written, [SHOWN, "boom ?\n"]);
    await term.turn();
    assert.deepEqual(term.answers, [], "a crash is no answer");
  });
}

test("it asks again on the same terminal, with its own 500 ms", async (t) => {
  const term = fakeTerminal(t);
  const first = term.ask();
  await term.tick(500);
  term.type("n");
  assert.equal(await first, false);
  const second = term.ask();
  term.type("y");
  await term.tick(500);
  await term.turn();
  assert.deepEqual(term.answers, [false], "the early y didn't count");
  term.type("y");
  assert.equal(await second, true);
  assert.deepEqual(term.written, [SHOWN, QUESTION, SHOWN, QUESTION]);
  assert.ok(term.restored());
});

for (const event of ["end", "error"]) {
  test(`a terminal that goes away at the question (${event}) ends the run as one that can't be read`, async (t) => {
    const term = fakeTerminal(t);
    const asked = term.ask();
    await term.tick(500);
    term.stdin.emit(event, new Error("read EIO"));
    assert.equal(await asked, false);
    assert.deepEqual(term.ends, ["unreadable restored=true"]);
  });
}
