import assert from "node:assert/strict";
import type { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { afterEach, test } from "node:test";
import { fakes } from "@fidant/transfer/sender-fakes";
import { type Recipient, TOO_SMALL_FOR_TEXT } from "@fidant/transfer/sender-state";
import { TEXT_NAME } from "@fidant/transfer/text-secret";
import { ARM_MS } from "./check-prompt.ts";
import { copyToClipboard, type MenuIo, runMenu } from "./menu.ts";
import { createSender } from "./sender.ts";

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

const terminals: EventEmitter[] = [];
// Ends a menu that a failed assertion left running: its timer would keep this file from ending.
afterEach(() => {
  for (const events of terminals.splice(0)) {
    events.emit("SIGTERM", "SIGTERM");
  }
});

/**
 * A terminal, a process and an exit for runMenu, recording what the menu did to them. No share
 * menu unless `extra` gives one, so no test opens the real one on macOS.
 */
function fakeIo(createSender: MenuIo["createSender"], extra: Partial<MenuIo> = {}) {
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
  terminals.push(events);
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
    share: false,
    openShare: () => {
      throw new Error("no share menu in this test");
    },
    ...extra,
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
  return { io, stdin, screen, events, errors, exits, restored, started };
}

const file = import.meta.filename;
const failing: MenuIo["createSender"] = () => Promise.reject(new Error("cannot open \x1b[31mfile"));

test("a sender that fails to start quits with 1 and its error, the terminal restored", {
  timeout: 5000,
}, async () => {
  const fake = fakeIo(failing);
  const ran = runMenu(
    {
      files: [{ path: file, size: 1 }],
      origin: "https://fidant.test",
      signalingUrl: "wss://fidant.test/signal",
      relayUrls: undefined,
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
        files: [{ path: file, size: 1 }],
        origin: "https://fidant.test",
        signalingUrl: "wss://fidant.test/signal",
        relayUrls: undefined,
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
        files: [{ path: file, size: 1 }],
        origin: "https://fidant.test",
        signalingUrl: "wss://fidant.test/signal",
        relayUrls: undefined,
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
      files: [{ path: file, size: 1 }],
      origin: "https://fidant.test",
      signalingUrl: "wss://fidant.test/signal",
      relayUrls: undefined,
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

test("a secret is sent as text, shown as Secret, and its unsendable end reads in the summary", {
  timeout: 5000,
}, async () => {
  const text = "hunter2 is the password";
  const given: Parameters<MenuIo["createSender"]>[0][] = [];
  const recipients: Recipient[] = [];
  const fakeSender: MenuIo["createSender"] = async (options) => {
    given.push(options);
    return {
      file: { name: TEXT_NAME, size: Buffer.byteLength(text) },
      state: () => ({ recipients }),
      add(name) {
        recipients.push({
          name,
          linkId: `id-${name}`,
          secret: "key",
          url: `https://fidant.test/r/id-${name}#key`,
          status: "failed",
          error: TOO_SMALL_FOR_TEXT,
          bytesSent: 0,
        });
        return `id-${name}`;
      },
      remove() {},
      allow() {},
      confirm() {},
      async close() {},
    };
  };
  const fake = fakeIo(fakeSender);
  const ran = runMenu(
    {
      texts: [text],
      origin: "https://fidant.test",
      signalingUrl: "wss://fidant.test/signal",
      relayUrls: ["turn:relay.test:3478"],
      names: ["Anna"],
      from: "Erik",
    },
    fake.io,
  );
  await fake.started();
  fake.stdin.emit("data", Buffer.from("\x1b[B\x1b[B\x1b[B\x1b[B\r"));
  const deadline = Date.now() + 4000;
  while (given.length === 0) {
    assert.ok(Date.now() < deadline, "the menu started the sender");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  // Lets the start command finish before quitting.
  await new Promise((resolve) => setTimeout(resolve, 10));
  fake.stdin.emit("data", Buffer.from("q"));
  assert.equal(await ran, 1);

  assert.deepEqual(given[0]?.texts, [text]);
  assert.deepEqual(given[0]?.paths, []);
  assert.equal(given[0]?.from, "Erik");
  assert.deepEqual(given[0]?.relayUrls, ["turn:relay.test:3478"]);
  const screen = fake.screen.join("");
  assert.ok(
    screen.includes("\x1b[H  fidant\x1b[K\r\n  Secret\x1b[K\r\n"),
    "the wordmark, then a header that reads Secret alone",
  );
  assert.ok(!screen.includes("hunter2"), "the secret never reaches the screen");
  assert.ok(!screen.includes(TEXT_NAME));
  assert.ok(!screen.includes(`${Buffer.byteLength(text)} B`), "nor its length");
  assert.ok(
    screen.endsWith(
      "Anna: the secret wasn't sent this time: its length would have shown on this connection\n",
    ),
  );
  assert.ok(!fake.errors.join("").includes("hunter2"));
});

test("a secret every recipient has says the secret, never the text", {
  timeout: 5000,
}, async () => {
  const text = "hunter2 is the password";
  const recipients: Recipient[] = [];
  let started = false;
  const fakeSender: MenuIo["createSender"] = async (options) => {
    started = true;
    return {
      file: { name: TEXT_NAME, size: Buffer.byteLength(text) },
      state: () => ({ recipients }),
      add(name) {
        recipients.push({
          name,
          linkId: `id-${name}`,
          secret: "key",
          url: `https://fidant.test/r/id-${name}#key`,
          status: "delivered",
          bytesSent: Buffer.byteLength(text),
        });
        setImmediate(() => options.onChange?.({ recipients }));
        return `id-${name}`;
      },
      remove() {},
      allow() {},
      confirm() {},
      async close() {},
    };
  };
  const fake = fakeIo(fakeSender);
  const ran = runMenu(
    {
      texts: [text],
      origin: "https://fidant.test",
      signalingUrl: "wss://fidant.test/signal",
      relayUrls: undefined,
      names: ["Anna"],
    },
    fake.io,
  );
  await fake.started();
  fake.stdin.emit("data", Buffer.from("\x1b[B\x1b[B\x1b[B\x1b[B\r"));
  const deadline = Date.now() + 4000;
  while (!started || !fake.screen.join("").includes("Every recipient")) {
    assert.ok(Date.now() < deadline, "the menu said every recipient has it");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  fake.stdin.emit("data", Buffer.from("q"));
  assert.equal(await ran, 0);
  const screen = fake.screen.join("");
  assert.match(screen, /Every recipient has the secret\. a adds another, q quits\./);
  assert.ok(screen.endsWith("Anna: delivered ✓\n"));
  assert.ok(!screen.includes("hunter2"));
});

test("a link that newly asks rings once and says so, and r allows our relay for it", {
  timeout: 5000,
}, async () => {
  let recipients: Recipient[] = [];
  const given: Parameters<MenuIo["createSender"]>[0][] = [];
  const allowed: string[] = [];
  const fakeSender: MenuIo["createSender"] = async (options) => {
    given.push(options);
    return {
      file: { name: "file", size: 1 },
      state: () => ({ recipients }),
      add(name) {
        recipients.push({
          name,
          linkId: `id-${name}`,
          secret: "key",
          url: `https://fidant.test/r/id-${name}#key`,
          status: "waiting",
          bytesSent: 0,
        });
        return `id-${name}`;
      },
      remove() {},
      allow(linkId) {
        allowed.push(linkId);
      },
      confirm() {},
      async close() {},
    };
  };
  const fake = fakeIo(fakeSender);
  const bells = () => fake.screen.filter((text) => text === "\x07").length;
  const ran = runMenu(
    {
      files: [{ path: file, size: 1 }],
      origin: "https://fidant.test",
      signalingUrl: "wss://fidant.test/signal",
      relayUrls: undefined,
      names: ["Anna"],
    },
    fake.io,
  );
  await fake.started();
  fake.stdin.emit("data", Buffer.from("\x1b[B\x1b[B\x1b[B\x1b[B\r"));
  const deadline = Date.now() + 4000;
  while (given.length === 0 || recipients.length === 0) {
    assert.ok(Date.now() < deadline, "the menu started the sender");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  // Lets the start command finish before the sender reports.
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(given[0]?.asks, true, "the menu answers the ask");

  // r on a link that doesn't ask does nothing.
  fake.stdin.emit("data", Buffer.from("r"));
  assert.deepEqual(allowed, []);
  assert.equal(bells(), 0);

  const asking = (attempt: string): Recipient[] => recipients.map((r) => ({ ...r, ask: attempt }));
  recipients = asking("a1");
  given[0]?.onChange?.({ recipients });
  given[0]?.onChange?.({ recipients });
  fake.stdin.emit("data", Buffer.from("\x1b[B\x1b[A"));
  assert.equal(bells(), 1, "one bell for one new ask, none on a redraw");
  fake.stdin.emit("data", Buffer.from("r"));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(allowed, ["id-Anna"]);

  // A later ask on a new attempt rings again.
  recipients = recipients.map(({ ask: _, ...r }) => r);
  given[0]?.onChange?.({ recipients });
  recipients = asking("a2");
  given[0]?.onChange?.({ recipients });
  assert.equal(bells(), 2);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.match(fake.screen.at(-1) ?? "", /Select it and press r/);

  // Bo asks too, and is removed: his question never comes back.
  const [anna] = recipients;
  assert.ok(anna);
  recipients = [anna, { ...anna, name: "Bo", linkId: "id-Bo", ask: "b1" }];
  given[0]?.onChange?.({ recipients });
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.match(fake.screen.at(-1) ?? "", /Bo's link couldn't connect directly/);
  recipients = [anna];
  given[0]?.onChange?.({ recipients });
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.match(fake.screen.at(-1) ?? "", /Anna's link couldn't connect directly/);

  // The recipient leaves, so r does nothing: the notice that named it goes.
  recipients = recipients.map(({ ask: _, ...r }) => r);
  given[0]?.onChange?.({ recipients });
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.doesNotMatch(fake.screen.at(-1) ?? "", /press r/);

  fake.stdin.emit("data", Buffer.from("q"));
  assert.equal(await ran, 1);
  const screen = fake.screen.join("");
  assert.ok(
    screen.includes(
      "Anna's link couldn't connect directly. Select it and press r to allow our relay.",
    ),
  );
});

test("with check, a new safety number rings once and shows on its row, and y or n answers it", {
  timeout: 5000,
}, async () => {
  let recipients: Recipient[] = [];
  const given: Parameters<MenuIo["createSender"]>[0][] = [];
  const confirmed: [string, boolean, string][] = [];
  const fakeSender: MenuIo["createSender"] = async (options) => {
    given.push(options);
    return {
      file: { name: "file", size: 1 },
      state: () => ({ recipients }),
      add(name) {
        recipients.push({
          name,
          linkId: `id-${name}`,
          secret: "key",
          url: `https://fidant.test/r/id-${name}#key`,
          status: "waiting",
          bytesSent: 0,
          check: true,
        });
        return `id-${name}`;
      },
      remove() {},
      allow() {},
      confirm(linkId, matches, number) {
        confirmed.push([linkId, matches, number]);
      },
      async close() {},
    };
  };
  const fake = fakeIo(fakeSender);
  const bells = () => fake.screen.filter((text) => text === "\x07").length;
  const ran = runMenu(
    {
      files: [{ path: file, size: 1 }],
      origin: "https://fidant.test",
      signalingUrl: "wss://fidant.test/signal",
      relayUrls: undefined,
      names: ["Anna", "Erik"],
      check: true,
    },
    fake.io,
  );
  await fake.started();
  fake.stdin.emit("data", Buffer.from("\x1b[B\x1b[B\x1b[B\x1b[B\x1b[B\r"));
  const deadline = Date.now() + 4000;
  while (given.length === 0 || recipients.length < 2) {
    assert.ok(Date.now() < deadline, "the menu started the sender");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(given[0]?.check, true, "every link has the safety number on");

  recipients = recipients.map((r) => ({ ...r, status: "checking" }));
  given[0]?.onChange?.({ recipients });
  // y before any number does nothing.
  fake.stdin.emit("data", Buffer.from("y"));
  assert.deepEqual(confirmed, []);
  given[0]?.onCheckNumber?.("id-Anna", "482 913");
  given[0]?.onCheckNumber?.("id-Erik", "105 227");
  given[0]?.onChange?.({ recipients });
  // A y typed for an earlier number, landing just after this one shows, does nothing.
  await new Promise((resolve) => setTimeout(resolve, 150));
  fake.stdin.emit("data", Buffer.from("y"));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(confirmed, [], "a key within the arming time answers nothing");
  await new Promise((resolve) => setTimeout(resolve, ARM_MS));
  let screen = fake.screen.join("");
  assert.match(screen, /Anna\s+safety number 482 913 · y matches · n differs/);
  assert.ok(
    screen.includes(
      "Erik's safety number is on their row. Compare it with the one they read aloud, then select their row and press y if it matches or n if it differs.",
    ),
  );
  fake.stdin.emit("data", Buffer.from("\x1b[B\x1b[A"));
  assert.equal(bells(), 2, "one bell per number, none on a redraw");

  fake.stdin.emit("data", Buffer.from("y"));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(confirmed, [["id-Anna", true, "482 913"]]);
  assert.match(fake.screen.join(""), /Anna\s+waiting for them to confirm/);
  // A second y on an answered row does nothing.
  fake.stdin.emit("data", Buffer.from("y"));
  fake.stdin.emit("data", Buffer.from("\x1b[Bn"));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(confirmed, [
    ["id-Anna", true, "482 913"],
    ["id-Erik", false, "105 227"],
  ]);

  // Anna's link connects again: a y for its new number is about that number, even when a newer
  // one arrives before the y runs, and that newer one still asks.
  given[0]?.onCheckNumber?.("id-Anna", "730 118");
  assert.match(fake.screen.at(-1) ?? "", /Anna\s+safety number 730 118/, "drawn at once");
  await new Promise((resolve) => setTimeout(resolve, ARM_MS + 20));
  fake.stdin.emit("data", Buffer.from("\x1b[Ay"));
  given[0]?.onCheckNumber?.("id-Anna", "264 905");
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(confirmed.at(-1), ["id-Anna", true, "730 118"]);
  await new Promise((resolve) => setTimeout(resolve, ARM_MS));
  assert.match(fake.screen.at(-1) ?? "", /Anna\s+safety number 264 905 · y matches · n differs/);
  fake.stdin.emit("data", Buffer.from("y"));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(confirmed.at(-1), ["id-Anna", true, "264 905"]);
  assert.match(fake.screen.at(-1) ?? "", /Anna\s+waiting for them to confirm/);

  // Erik's number differed: his next one says so in the notice, too.
  recipients = recipients.map((r) => (r.name === "Erik" ? { ...r, lastCheck: "differed" } : r));
  given[0]?.onChange?.({ recipients });
  given[0]?.onCheckNumber?.("id-Erik", "318 640");
  assert.ok(
    fake.screen
      .at(-1)
      ?.includes(
        "Erik's safety number is on their row. The number was marked as different before. Someone may be in between, so check every digit.",
      ),
  );

  // Anna's was cut off, which is no warning.
  recipients = recipients.map((r) => (r.name === "Anna" ? { ...r, lastCheck: "cut" } : r));
  given[0]?.onChange?.({ recipients });
  given[0]?.onCheckNumber?.("id-Anna", "551 872");
  assert.ok(fake.screen.at(-1)?.includes("Anna's safety number is on their row. Compare it"));

  // Erik's next number asks last, and his attempt ends: the notice is about Anna's, which still asks.
  given[0]?.onCheckNumber?.("id-Erik", "402 775");
  assert.match(fake.screen.at(-1) ?? "", /Erik's safety number is on their row/);
  recipients = recipients.map((r) => (r.name === "Erik" ? { ...r, status: "waiting" } : r));
  given[0]?.onChange?.({ recipients });
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.match(fake.screen.at(-1) ?? "", /Anna's safety number is on their row/);

  // Both have ended: neither number shows again, nothing asks for y or n, and the summary holds no digits.
  recipients = recipients.map((r) => ({ ...r, status: "waiting" }));
  given[0]?.onChange?.({ recipients });
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.doesNotMatch(fake.screen.at(-1) ?? "", /press y|y matches/);

  // Another notice stays when the question before it goes.
  recipients = recipients.map((r) => (r.name === "Anna" ? { ...r, status: "checking" } : r));
  given[0]?.onChange?.({ recipients });
  given[0]?.onCheckNumber?.("id-Anna", "690 134");
  fake.stdin.emit("data", Buffer.from("q"));
  recipients = recipients.map((r) => ({ ...r, status: "waiting" }));
  given[0]?.onChange?.({ recipients });
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.match(fake.screen.at(-1) ?? "", /Still sending\. Press q again/);
  fake.stdin.emit("data", Buffer.from("q"));
  assert.equal(await ran, 1);
  screen = fake.screen.join("");
  const after = screen.slice(screen.lastIndexOf("\x1b[?1049l"));
  assert.doesNotMatch(after, /482|913|105|227|730|118|264|905|318|640|551|872|402|775|690|134/);
  assert.match(
    after,
    /Anna: waiting for them to open the link again\n {2}An earlier connection ended before the safety number was confirmed\.\nErik/,
  );
  assert.match(
    after,
    /Erik: waiting for them to open the link again\n {2}The safety number was marked as different\.\n {2}A digit may have been misheard, or someone may have been in between\.\n$/,
  );
});

/**
 * A sender with Anna waiting, whose close resolves only once `release` runs, as a socket whose
 * close frame isn't out yet. `closes` counts the calls.
 */
function heldSender() {
  const recipients: Recipient[] = [];
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let closes = 0;
  const removed: string[] = [];
  const createSender: MenuIo["createSender"] = async () => ({
    file: { name: "file", size: 1 },
    state: () => ({ recipients }),
    add(name) {
      recipients.push({
        name,
        linkId: `id-${name}`,
        secret: "key",
        url: `https://fidant.test/r/id-${name}#key`,
        status: "waiting",
        bytesSent: 0,
      });
      return `id-${name}`;
    },
    remove(linkId) {
      removed.push(linkId);
      recipients.splice(
        recipients.findIndex((r) => r.linkId === linkId),
        1,
      );
    },
    allow() {},
    confirm() {},
    close() {
      closes++;
      return held;
    },
  });
  return { createSender, release: () => release(), closes: () => closes, recipients, removed };
}

/** Starts the menu with Anna and waits until its sender has started. */
async function startedMenu(fake: ReturnType<typeof fakeIo>) {
  const ran = runMenu(
    {
      files: [{ path: file, size: 1 }],
      origin: "https://fidant.test",
      signalingUrl: "wss://fidant.test/signal",
      relayUrls: undefined,
      names: ["Anna"],
    },
    fake.io,
  );
  await fake.started();
  fake.stdin.emit("data", Buffer.from("\x1b[B\x1b[B\x1b[B\x1b[B\r"));
  const deadline = Date.now() + 4000;
  while (!fake.screen.join("").includes("Select a recipient and press c")) {
    assert.ok(Date.now() < deadline, "the menu started the sender");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  // Wrapped, so awaiting this doesn't await the menu's end.
  return { ran };
}

test("d on a recipient who is receiving asks first, and a second d removes them", {
  timeout: 5000,
}, async () => {
  const held = heldSender();
  const fake = fakeIo(held.createSender);
  const { ran } = await startedMenu(fake);
  // The menu reads the sender's state at each key, so Anna is receiving from here on.
  Object.assign(held.recipients[0] as Recipient, { status: "receiving" });
  fake.stdin.emit("data", Buffer.from("d"));
  await shows(fake, "Anna's transfer is in progress. Press d or Backspace again");
  assert.deepEqual(held.removed, [], "the first d only asks");
  fake.stdin.emit("data", Buffer.from("d"));
  const deadline = Date.now() + 4000;
  while (held.removed.length === 0) {
    assert.ok(Date.now() < deadline, "the second d removes Anna");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  assert.deepEqual(held.removed, ["id-Anna"]);
  held.release();
  fake.stdin.emit("data", Buffer.from("q"));
  assert.equal(await ran, 1);
});

test("SIGINT restores the terminal at once and exits only after the socket closed", {
  timeout: 5000,
}, async () => {
  const held = heldSender();
  const fake = fakeIo(held.createSender);
  await startedMenu(fake);
  fake.events.emit("SIGINT", "SIGINT");
  assert.ok(fake.restored());
  assert.equal(held.closes(), 1);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(fake.exits, [], "no exit while the close frame may not be out");
  held.release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(fake.exits, [130]);
});

test("a crash exits within the close cap when the socket never closes", {
  timeout: 5000,
}, async () => {
  const f = fakes();
  // A server that never answers the close frame.
  f.holdClose();
  const fake = fakeIo((options) => createSender({ ...options, ...f.seams, closeWaitMs: 50 }));
  await startedMenu(fake);
  const at = Date.now();
  fake.events.emit("uncaughtException", new Error("boom"));
  assert.ok(fake.restored());
  assert.deepEqual(fake.errors, ["boom\n"]);
  assert.equal(f.closes(), 1);
  assert.deepEqual(fake.exits, []);
  const deadline = Date.now() + 4000;
  while (fake.exits.length === 0) {
    assert.ok(Date.now() < deadline, "the menu exited");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.deepEqual(fake.exits, [1]);
  assert.ok(Date.now() - at >= 40, "it waited for the cap");
});

test("quitting prints the summary, then returns only after the socket closed", {
  timeout: 5000,
}, async () => {
  const held = heldSender();
  const fake = fakeIo(held.createSender);
  const { ran } = await startedMenu(fake);
  let returned = false;
  void ran.then(() => {
    returned = true;
  });
  fake.stdin.emit("data", Buffer.from("q"));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(held.closes(), 1);
  assert.equal(
    fake.screen.at(-1),
    "Anna: waiting for them to open the link\n",
    "the summary is out",
  );
  assert.equal(returned, false, "runMenu waits for the close");
  held.release();
  assert.equal(await ran, 1);
  assert.deepEqual(fake.exits, []);
});

test("quitting once everything went out, before the receipt, says in the summary that it may have arrived", {
  timeout: 5000,
}, async () => {
  const held = heldSender();
  let given: Parameters<MenuIo["createSender"]>[0] | undefined;
  const fake = fakeIo(async (options) => {
    given = options;
    return held.createSender(options);
  });
  const { ran } = await startedMenu(fake);
  const [anna] = held.recipients;
  assert.ok(anna);
  given?.onChange?.({ recipients: [{ ...anna, status: "receiving", endSent: true }] });
  // The first asks whether to quit while sending.
  fake.stdin.emit("data", Buffer.from("q"));
  fake.stdin.emit("data", Buffer.from("q"));
  held.release();
  assert.equal(await ran, 1);
  assert.match(
    fake.screen.at(-1) ?? "",
    /^Anna: .*\n {2}What you sent may have arrived\. Ask Anna before you send it again\.\n$/m,
  );
});

test("a change or a log while the close is held paints nothing on the main screen", {
  timeout: 5000,
}, async () => {
  const held = heldSender();
  let given: Parameters<MenuIo["createSender"]>[0] | undefined;
  const fake = fakeIo(async (options) => {
    given = options;
    return held.createSender(options);
  });
  await startedMenu(fake);
  fake.stdin.emit("data", Buffer.from("s"));
  fake.events.emit("SIGTERM", "SIGTERM");
  assert.ok(fake.restored());
  const at = fake.screen.length;
  // A late change and a log line, as a sender or the queue would send. Each schedules a draw
  // 100 ms later, which the wait below lets run.
  given?.onChange?.({ recipients: held.recipients });
  given?.log?.("late line");
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.deepEqual(fake.screen.slice(at), [], "nothing is written after the terminal is restored");
  assert.deepEqual(fake.exits, []);
  held.release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(fake.exits, [143]);
});

test("a crash while a signal's close is held is caught, not left to Node's handler", {
  timeout: 5000,
}, async () => {
  const held = heldSender();
  const fake = fakeIo(held.createSender);
  await startedMenu(fake);
  fake.events.emit("SIGTERM", "SIGTERM");
  // Without a listener, Node's default handler would print the error raw and exit with its code.
  for (const event of ["uncaughtException", "unhandledRejection"]) {
    assert.equal(fake.events.listenerCount(event), 1, event);
    fake.events.emit(event, new Error("late \x07"));
  }
  assert.deepEqual(fake.errors, [], "a late error is ignored");
  assert.deepEqual(fake.exits, []);
  held.release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(fake.exits, [143], "the signal's code stands");
  assert.equal(held.closes(), 1);
  for (const event of ["uncaughtException", "unhandledRejection"]) {
    assert.equal(fake.events.listenerCount(event), 0, event);
  }
});

test("a crash while a quit's close is held is caught and keeps the quit's code", {
  timeout: 5000,
}, async () => {
  const held = heldSender();
  const fake = fakeIo(held.createSender);
  const { ran } = await startedMenu(fake);
  fake.stdin.emit("data", Buffer.from("q"));
  await new Promise((resolve) => setImmediate(resolve));
  const errors = fake.errors.length;
  for (const event of ["uncaughtException", "unhandledRejection"]) {
    assert.equal(fake.events.listenerCount(event), 1, event);
    fake.events.emit(event, new Error("late"));
  }
  assert.equal(fake.errors.length, errors, "a late error is ignored");
  held.release();
  assert.equal(await ran, 1);
  assert.deepEqual(fake.exits, []);
  assert.equal(held.closes(), 1);
  for (const event of ["uncaughtException", "unhandledRejection"]) {
    assert.equal(fake.events.listenerCount(event), 0, event);
  }
});

/** A sender with Anna waiting whose close throws at once, as a peer.close() that fails. */
function throwingSender(): MenuIo["createSender"] {
  return async () => ({
    file: { name: "file", size: 1 },
    state: () => ({ recipients: [] }),
    add: (name) => `id-${name}`,
    remove() {},
    allow() {},
    confirm() {},
    close() {
      throw new Error("close failed");
    },
  });
}

test("a close that throws on quit rejects and leaves no crash handlers behind", {
  timeout: 5000,
}, async () => {
  const fake = fakeIo(throwingSender());
  const { ran } = await startedMenu(fake);
  const outcome = ran.then(
    () => undefined,
    (error: unknown) => error,
  );
  fake.stdin.emit("data", Buffer.from("q"));
  assert.match(String(await outcome), /close failed/);
  for (const event of ["uncaughtException", "unhandledRejection", "SIGINT", "SIGTERM", "SIGHUP"]) {
    assert.equal(fake.events.listenerCount(event), 0, event);
  }
  assert.ok(fake.restored());
});

test("a crash whose close throws still exits and gives the crash handlers back", {
  timeout: 5000,
}, async () => {
  const fake = fakeIo(throwingSender());
  await startedMenu(fake);
  assert.throws(() => fake.events.emit("uncaughtException", new Error("boom")), /close failed/);
  assert.deepEqual(fake.exits, [1]);
  assert.match(fake.errors.join(""), /boom/);
  assert.equal(fake.events.listenerCount("uncaughtException"), 0);
  assert.equal(fake.events.listenerCount("unhandledRejection"), 0);
});

test("a crash whose error cannot be written still exits", { timeout: 5000 }, async () => {
  const fake = fakeIo(failing);
  const ran = runMenu(
    {
      files: [{ path: file, size: 1 }],
      origin: "https://fidant.test",
      signalingUrl: "wss://fidant.test/signal",
      relayUrls: undefined,
      names: ["Anna"],
    },
    fake.io,
  );
  await fake.started();
  fake.io.stderr.write = () => {
    throw new Error("stderr gone");
  };
  assert.throws(() => fake.events.emit("uncaughtException", new Error("boom")), /stderr gone/);
  assert.deepEqual(fake.exits, [1]);
  assert.equal(fake.events.listenerCount("uncaughtException"), 0);
  void ran.catch(() => {});
});

test("the test hooks' seams reach the sender the menu starts", { timeout: 5000 }, async () => {
  const given: Parameters<MenuIo["createSender"]>[0][] = [];
  const recipients: Recipient[] = [];
  const fakeSender: MenuIo["createSender"] = async (options) => {
    given.push(options);
    return {
      file: { name: "f", size: 1 },
      state: () => ({ recipients }),
      add: () => undefined,
      remove() {},
      allow() {},
      confirm() {},
      async close() {},
    };
  };
  const rtc = class {} as unknown as typeof RTCPeerConnection;
  const fake = fakeIo(fakeSender);
  const ran = runMenu(
    {
      files: [{ path: file, size: 1 }],
      origin: "https://fidant.test",
      signalingUrl: "wss://fidant.test/signal",
      relayUrls: undefined,
      names: ["Anna"],
      sender: { rtc, setupTimeoutMs: 1234 },
    },
    fake.io,
  );
  await fake.started();
  fake.stdin.emit("data", Buffer.from("\x1b[B\x1b[B\x1b[B\x1b[B\r"));
  const deadline = Date.now() + 4000;
  while (given.length === 0) {
    assert.ok(Date.now() < deadline, "the menu started the sender");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  await new Promise((resolve) => setTimeout(resolve, 10));
  fake.stdin.emit("data", Buffer.from("q"));
  await ran;
  assert.equal(given[0]?.rtc, rtc);
  assert.equal(given[0]?.setupTimeoutMs, 1234);
  assert.deepEqual(given[0]?.paths, [file]);
  assert.equal(given[0]?.asks, true);
});

test("without the test hooks the menu's sender gets no seams", { timeout: 5000 }, async () => {
  const given: Parameters<MenuIo["createSender"]>[0][] = [];
  const fakeSender: MenuIo["createSender"] = async (options) => {
    given.push(options);
    return {
      file: { name: "f", size: 1 },
      state: () => ({ recipients: [] }),
      add: () => undefined,
      remove() {},
      allow() {},
      confirm() {},
      async close() {},
    };
  };
  const fake = fakeIo(fakeSender);
  const ran = runMenu(
    {
      files: [{ path: file, size: 1 }],
      origin: "https://fidant.test",
      signalingUrl: "wss://fidant.test/signal",
      relayUrls: undefined,
      names: ["Anna"],
    },
    fake.io,
  );
  await fake.started();
  fake.stdin.emit("data", Buffer.from("\x1b[B\x1b[B\x1b[B\x1b[B\r"));
  const deadline = Date.now() + 4000;
  while (given.length === 0) {
    assert.ok(Date.now() < deadline, "the menu started the sender");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  await new Promise((resolve) => setTimeout(resolve, 10));
  fake.stdin.emit("data", Buffer.from("q"));
  await ran;
  for (const seam of ["connect", "createPeer", "rtc", "setupTimeoutMs", "closeWaitMs"]) {
    assert.equal(seam in (given[0] ?? {}), false, seam);
  }
});

/** A share menu for runMenu that opens as `opens` says, recording each link and close. */
function fakeShare(opens: boolean[] = []) {
  const urls: string[] = [];
  const menus: { closes: number; end(code: number | null): void }[] = [];
  const openShare: MenuIo["openShare"] = (url) => {
    urls.push(url);
    let end: (code: number | null) => void = () => {};
    const done = new Promise<number | null>((resolve) => {
      end = resolve;
    });
    const menu = {
      closes: 0,
      end,
    };
    menus.push(menu);
    return {
      ready: Promise.resolve({ opened: opens.shift() ?? true, done }),
      close() {
        menu.closes++;
        end(null);
      },
    };
  };
  return { openShare, urls, menus };
}

/** Waits until the screen shows `text` after the `from`th write. */
async function shows(fake: ReturnType<typeof fakeIo>, text: string, from = 0) {
  const deadline = Date.now() + 4000;
  while (!fake.screen.slice(from).join("").includes(text)) {
    assert.ok(Date.now() < deadline, `the screen shows ${text}`);
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

const SHARED =
  "Pick where to send Anna's link. It holds the key to the file: send it only to them.";
const OPENING = "Opening the share menu…";
const SHARE_FAILED = "Couldn't open the share menu. Press c to copy the link or v to view it.";

test("s opens the share menu with the selected recipient's link, one at a time", {
  timeout: 5000,
}, async () => {
  const sender = heldSender();
  const share = fakeShare();
  const fake = fakeIo(sender.createSender, { share: true, openShare: share.openShare });
  const { ran } = await startedMenu(fake);
  const screen = fake.screen.join("");
  assert.ok(
    screen.includes(
      "Select a recipient and press c to copy their link, s to share it or v to view it.",
    ),
  );
  assert.ok(screen.includes("c copy link · v view link · s share · a/+ add"));

  let mark = fake.screen.length;
  fake.stdin.emit("data", Buffer.from("s"));
  await shows(fake, SHARED, mark);
  // The link exactly as c copies it, with no newline.
  assert.deepEqual(share.urls, ["https://fidant.test/r/id-Anna#key"]);

  // A second s closes the open menu before it opens another.
  mark = fake.screen.length;
  fake.stdin.emit("data", Buffer.from("s"));
  await shows(fake, SHARED, mark);
  assert.equal(share.urls.length, 2);
  assert.deepEqual(
    share.menus.map((menu) => menu.closes),
    [1, 0],
  );

  // The service the sender picked fails later: the menu says so.
  mark = fake.screen.length;
  share.menus[1]?.end(1);
  await shows(fake, SHARE_FAILED, mark);

  // s on the add row shares nothing.
  fake.stdin.emit("data", Buffer.from("\x1b[Bs"));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(share.urls.length, 2);

  sender.release();
  fake.stdin.emit("data", Buffer.from("q"));
  assert.equal(await ran, 1);
});

test("a share menu that can't open says so and names c and v", { timeout: 5000 }, async () => {
  const sender = heldSender();
  const share = fakeShare([false]);
  const fake = fakeIo(sender.createSender, { share: true, openShare: share.openShare });
  const { ran } = await startedMenu(fake);
  const mark = fake.screen.length;
  fake.stdin.emit("data", Buffer.from("s"));
  await shows(fake, SHARE_FAILED, mark);
  assert.ok(!fake.screen.slice(mark).join("").includes("Pick where"));
  sender.release();
  fake.stdin.emit("data", Buffer.from("q"));
  assert.equal(await ran, 1);
});

test("without a share menu s does nothing and nothing names it", { timeout: 5000 }, async () => {
  const sender = heldSender();
  const share = fakeShare();
  const fake = fakeIo(sender.createSender, { share: false, openShare: share.openShare });
  const { ran } = await startedMenu(fake);
  const mark = fake.screen.length;
  fake.stdin.emit("data", Buffer.from("s"));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(share.urls, []);
  const screen = fake.screen.join("");
  assert.ok(screen.includes("Select a recipient and press c to copy their link, or v to view it."));
  assert.ok(screen.includes("c copy link · v view link · a/+ add"));
  assert.ok(!screen.includes("share"));
  assert.ok(!fake.screen.slice(mark).join("").includes("Couldn't"));
  sender.release();
  fake.stdin.emit("data", Buffer.from("q"));
  assert.equal(await ran, 1);
});

test("quitting closes an open share menu", { timeout: 5000 }, async () => {
  const sender = heldSender();
  const share = fakeShare();
  const fake = fakeIo(sender.createSender, { share: true, openShare: share.openShare });
  const { ran } = await startedMenu(fake);
  const mark = fake.screen.length;
  fake.stdin.emit("data", Buffer.from("s"));
  await shows(fake, SHARED, mark);
  sender.release();
  fake.stdin.emit("data", Buffer.from("q"));
  assert.equal(await ran, 1);
  assert.deepEqual(
    share.menus.map((menu) => menu.closes),
    [1],
  );
});

test("a signal closes an open share menu", { timeout: 5000 }, async () => {
  const sender = heldSender();
  const share = fakeShare();
  const fake = fakeIo(sender.createSender, { share: true, openShare: share.openShare });
  await startedMenu(fake);
  const mark = fake.screen.length;
  fake.stdin.emit("data", Buffer.from("s"));
  await shows(fake, SHARED, mark);
  fake.events.emit("SIGTERM", "SIGTERM");
  assert.ok(fake.restored());
  assert.deepEqual(
    share.menus.map((menu) => menu.closes),
    [1],
  );
  sender.release();
});

/** A share menu for runMenu whose helper starts only when the test says, as a slow osascript. */
function slowShare() {
  const starts: { open(opened: boolean): void; closes: number }[] = [];
  const openShare: MenuIo["openShare"] = () => {
    let resolve: (menu: { opened: boolean; done: Promise<number | null> }) => void = () => {};
    const ready = new Promise<{ opened: boolean; done: Promise<number | null> }>((r) => {
      resolve = r;
    });
    const start = {
      closes: 0,
      open(opened: boolean) {
        resolve({ opened, done: new Promise<number | null>(() => {}) });
      },
    };
    starts.push(start);
    return {
      ready,
      // As the real handle: killing the helper settles it, not opened.
      close() {
        start.closes++;
        resolve({ opened: false, done: Promise.resolve(null) });
      },
    };
  };
  return { openShare, starts };
}

/** Waits until `count` helpers have started. */
async function started(share: ReturnType<typeof slowShare>, count: number) {
  const deadline = Date.now() + 4000;
  while (share.starts.length < count) {
    assert.ok(Date.now() < deadline, "s started the share menu");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

test("q while the share menu starts kills the helper before the menu is given back", {
  timeout: 5000,
}, async () => {
  const sender = heldSender();
  const share = slowShare();
  const fake = fakeIo(sender.createSender, { share: true, openShare: share.openShare });
  const { ran } = await startedMenu(fake);
  fake.stdin.emit("data", Buffer.from("s"));
  await started(share, 1);
  fake.stdin.emit("data", Buffer.from("q"));
  const deadline = Date.now() + 4000;
  while (fake.stdin.raw || !fake.screen.join("").includes("\x1b[?1049l")) {
    assert.ok(Date.now() < deadline, "q quit while the share menu was starting");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  // Killed during restore, with nothing settled: no helper outlives the CLI.
  assert.equal(share.starts[0]?.closes, 1);
  assert.ok(!fake.screen.join("").includes("Pick where"));
  sender.release();
  assert.equal(await ran, 1);
});

test("an s queued behind q starts no share menu after the menu ends", {
  timeout: 5000,
}, async () => {
  const sender = heldSender();
  const share = slowShare();
  const fake = fakeIo(sender.createSender, { share: true, openShare: share.openShare });
  const { ran } = await startedMenu(fake);
  fake.stdin.emit("data", Buffer.from("qs"));
  sender.release();
  assert.equal(await ran, 1);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(share.starts.length, 0);
});

test("a signal while the share menu starts kills the helper at once", {
  timeout: 5000,
}, async () => {
  const sender = heldSender();
  const share = slowShare();
  const fake = fakeIo(sender.createSender, { share: true, openShare: share.openShare });
  await startedMenu(fake);
  fake.stdin.emit("data", Buffer.from("s"));
  await started(share, 1);
  fake.events.emit("SIGTERM", "SIGTERM");
  assert.equal(share.starts[0]?.closes, 1);
  sender.release();
});

test("a second s while the first share menu starts kills the first at once", {
  timeout: 5000,
}, async () => {
  const sender = heldSender();
  const share = slowShare();
  const fake = fakeIo(sender.createSender, { share: true, openShare: share.openShare });
  const { ran } = await startedMenu(fake);
  let mark = fake.screen.length;
  fake.stdin.emit("data", Buffer.from("s"));
  fake.stdin.emit("data", Buffer.from("s"));
  await started(share, 2);
  await shows(fake, OPENING, mark);
  assert.ok(!fake.screen.slice(mark).join("").includes("Pick where"));
  // The first is killed without settling; the second is untouched.
  assert.deepEqual(
    share.starts.map((start) => start.closes),
    [1, 0],
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(!fake.screen.slice(mark).join("").includes(SHARE_FAILED));

  mark = fake.screen.length;
  share.starts[1]?.open(true);
  await shows(fake, SHARED, mark);
  assert.equal(share.starts[1]?.closes, 0);

  sender.release();
  fake.stdin.emit("data", Buffer.from("q"));
  assert.equal(await ran, 1);
  assert.deepEqual(
    share.starts.map((start) => start.closes),
    [1, 1],
  );
});

test("removing the recipient whose share menu is open or starting closes it", {
  timeout: 5000,
}, async () => {
  for (const settle of [false, true]) {
    const sender = heldSender();
    const share = slowShare();
    const fake = fakeIo(sender.createSender, { share: true, openShare: share.openShare });
    const { ran } = await startedMenu(fake);
    const mark = fake.screen.length;
    fake.stdin.emit("data", Buffer.from("s"));
    await started(share, 1);
    if (settle) {
      share.starts[0]?.open(true);
      await shows(fake, SHARED, mark);
    }
    fake.stdin.emit("data", Buffer.from("d"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(share.starts[0]?.closes, 1, settle ? "open" : "starting");
    sender.release();
    fake.stdin.emit("data", Buffer.from("q"));
    assert.equal(await ran, 1);
  }
});

test("s shows that the menu is opening, in place of the last recipient's notice", {
  timeout: 5000,
}, async () => {
  const sender = heldSender();
  const share = slowShare();
  const fake = fakeIo(sender.createSender, { share: true, openShare: share.openShare });
  const { ran } = await startedMenu(fake);
  const mark = fake.screen.length;
  fake.stdin.emit("data", Buffer.from("s"));
  await shows(fake, OPENING, mark);
  assert.ok(!fake.screen.slice(mark).join("").includes("Pick where"));
  sender.release();
  fake.stdin.emit("data", Buffer.from("q"));
  assert.equal(await ran, 1);
});

test("a share menu that fails late says so once it settles", { timeout: 5000 }, async () => {
  const sender = heldSender();
  const share = slowShare();
  const fake = fakeIo(sender.createSender, { share: true, openShare: share.openShare });
  const { ran } = await startedMenu(fake);
  fake.stdin.emit("data", Buffer.from("s"));
  const deadline = Date.now() + 4000;
  while (share.starts.length < 1) {
    assert.ok(Date.now() < deadline, "s started the share menu");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  const mark = fake.screen.length;
  share.starts[0]?.open(false);
  await shows(fake, SHARE_FAILED, mark);
  sender.release();
  fake.stdin.emit("data", Buffer.from("q"));
  assert.equal(await ran, 1);
});

test("a character split across two reads reaches a new recipient's name whole", {
  timeout: 5000,
}, async () => {
  const sender = heldSender();
  const fake = fakeIo(sender.createSender);
  const { ran } = await startedMenu(fake);
  const å = Buffer.from("å");
  fake.stdin.emit("data", Buffer.from("aB"));
  fake.stdin.emit("data", å.subarray(0, 1));
  fake.stdin.emit("data", å.subarray(1));
  fake.stdin.emit("data", Buffer.from("\r"));
  try {
    const deadline = Date.now() + 4000;
    while (sender.recipients.length < 2) {
      assert.ok(Date.now() < deadline, "the menu added the recipient");
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    assert.equal(sender.recipients[1]?.name, "Bå");
  } finally {
    sender.release();
    fake.stdin.emit("data", Buffer.from("q"));
    assert.equal(await ran, 1);
  }
});
