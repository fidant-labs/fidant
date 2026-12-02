import assert from "node:assert/strict";
import type { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { copyToClipboard, type MenuIo, runMenu } from "./menu.ts";

type Outcome = "missing" | "fails" | "copies";

/** A spawn whose tools behave as `outcomes` says, recording each run and what it was given. */
function fakeSpawn(outcomes: Record<string, Outcome>) {
  const runs: string[] = [];
  const written: string[] = [];
  const run = ((command: string) => {
    runs.push(command);
    const child = new EventEmitter() as EventEmitter & {
      stdin: EventEmitter & { end(text: string): void };
    };
    const stdin = new EventEmitter() as EventEmitter & { end(text: string): void };
    const outcome = outcomes[command] ?? "missing";
    stdin.end = (text: string) => {
      if (outcome === "missing") {
        // As Node does for a tool that never started: EPIPE on its stdin.
        setImmediate(() =>
          stdin.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" })),
        );
      } else {
        written.push(text);
      }
    };
    child.stdin = stdin;
    setImmediate(() => {
      if (outcome === "missing") {
        // A missing tool can emit both `error` and `close`.
        child.emit(
          "error",
          Object.assign(new Error(`spawn ${command} ENOENT`), { code: "ENOENT" }),
        );
        child.emit("close", -2);
      } else {
        child.emit("close", outcome === "copies" ? 0 : 1);
      }
    });
    return child;
  }) as unknown as typeof spawn;
  return { run, runs, written };
}

test("a missing tool that emits error and close runs the next tool once", async () => {
  const fake = fakeSpawn({ "wl-copy": "missing", xclip: "copies" });
  assert.equal(await copyToClipboard("link", "linux", fake.run), true);
  // Let any late event of the missing tool fire.
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(fake.runs, ["wl-copy", "xclip"]);
  assert.deepEqual(fake.written, ["link"]);
});

test("every tool missing or failing gives false, each tried once", async () => {
  const fake = fakeSpawn({ "wl-copy": "missing", xclip: "fails", xsel: "missing" });
  assert.equal(await copyToClipboard("link", "linux", fake.run), false);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(fake.runs, ["wl-copy", "xclip", "xsel"]);
});

test("macOS uses pbcopy", async () => {
  const fake = fakeSpawn({ pbcopy: "copies" });
  assert.equal(await copyToClipboard("link", "darwin", fake.run), true);
  assert.deepEqual(fake.runs, ["pbcopy"]);
});

/** A terminal, a process and an exit for runMenu, recording what the menu did to them. */
function fakeIo(createSender: MenuIo["createSender"]) {
  const stdin = new EventEmitter() as EventEmitter & {
    raw: boolean;
    setRawMode(raw: boolean): void;
    resume(): void;
    pause(): void;
  };
  stdin.raw = false;
  stdin.setRawMode = (raw) => {
    stdin.raw = raw;
  };
  stdin.resume = () => {};
  stdin.pause = () => {};
  const screen: string[] = [];
  const stdout = Object.assign(new EventEmitter(), {
    write: (text: string) => screen.push(text) > 0,
    hasColors: () => false,
  });
  const errors: string[] = [];
  const stderr = { write: (text: string) => errors.push(text) > 0 };
  const events = new EventEmitter();
  const exits: number[] = [];
  const io = {
    stdin,
    stdout,
    stderr,
    events,
    exit: (code: number) => {
      exits.push(code);
    },
    createSender,
  } as unknown as MenuIo;
  /** Whether the terminal is back as it was: cooked mode, cursor shown, main screen. */
  const restored = () => !stdin.raw && screen.at(-1)?.endsWith("\x1b[?25h\x1b[?1049l") === true;
  /** Resolves once the menu has taken the terminal, so a test waits for raw mode. */
  const started = async () => {
    const deadline = Date.now() + 4000;
    while (!stdin.raw) {
      assert.ok(Date.now() < deadline, "the menu took the terminal");
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
  };
  return { io, stdin, events, errors, exits, restored, started };
}

const file = import.meta.filename;
const failing: MenuIo["createSender"] = () => Promise.reject(new Error("cannot open \x1b[31mfile"));

test("a sender that fails to start quits with 1 and its error, the terminal restored", {
  timeout: 5000,
}, async () => {
  const fake = fakeIo(failing);
  const ran = runMenu(
    {
      path: file,
      size: 1,
      origin: "https://fidant.test",
      signalingUrl: "wss://fidant.test/signal",
      names: ["Anna"],
    },
    fake.io,
  );
  // Down to "Start sending", then Enter.
  await fake.started();
  fake.stdin.emit("data", Buffer.from("\x1b[B\x1b[B\x1b[B\x1b[B\r"));
  assert.equal(await ran, 1);
  assert.ok(fake.restored());
  // The error's message passes through printable, so its escape can't reach the terminal.
  assert.deepEqual(fake.errors, ["Could not start sending: cannot open ?[31mfile\n"]);
  assert.equal(fake.events.listenerCount("SIGTERM"), 0);
  assert.equal(fake.events.listenerCount("uncaughtException"), 0);
});

for (const [signal, code] of [
  ["SIGTERM", 143],
  ["SIGHUP", 129],
  ["SIGINT", 130],
] as const) {
  test(`${signal} restores the terminal and exits with ${code}`, { timeout: 5000 }, async () => {
    const fake = fakeIo(failing);
    void runMenu(
      {
        path: file,
        size: 1,
        origin: "https://fidant.test",
        signalingUrl: "wss://fidant.test/signal",
      },
      fake.io,
    );
    await fake.started();
    assert.ok(fake.stdin.raw);
    fake.events.emit(signal, signal);
    assert.ok(fake.restored());
    assert.deepEqual(fake.exits, [code]);
    assert.equal(fake.events.listenerCount("SIGTERM"), 0);
    assert.equal(fake.events.listenerCount("unhandledRejection"), 0);
  });
}

for (const event of ["uncaughtException", "unhandledRejection"]) {
  test(`${event} restores the terminal, prints the error and exits with 1`, {
    timeout: 5000,
  }, async () => {
    const fake = fakeIo(failing);
    void runMenu(
      {
        path: file,
        size: 1,
        origin: "https://fidant.test",
        signalingUrl: "wss://fidant.test/signal",
      },
      fake.io,
    );
    await fake.started();
    fake.events.emit(event, new Error("boom \x07"));
    assert.ok(fake.restored());
    assert.deepEqual(fake.errors, ["boom ?\n"]);
    assert.deepEqual(fake.exits, [1]);
    assert.equal(fake.events.listenerCount("SIGINT"), 0);
  });
}

test("quitting removes the handlers and restores the terminal once", {
  timeout: 5000,
}, async () => {
  const fake = fakeIo(failing);
  const ran = runMenu(
    {
      path: file,
      size: 1,
      origin: "https://fidant.test",
      signalingUrl: "wss://fidant.test/signal",
    },
    fake.io,
  );
  await fake.started();
  fake.stdin.emit("data", Buffer.from("q"));
  assert.equal(await ran, 1);
  assert.ok(fake.restored());
  for (const event of ["SIGTERM", "SIGHUP", "SIGINT", "uncaughtException", "unhandledRejection"]) {
    assert.equal(fake.events.listenerCount(event), 0, event);
  }
  assert.deepEqual(fake.exits, []);
});
