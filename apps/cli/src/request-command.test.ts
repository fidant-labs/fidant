import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { type TestContext, test } from "node:test";
import { EXIT } from "./exit-codes.ts";
import type { ReceiverEnd, ReceiverEvent, ReceiverOptions } from "./receiver.ts";
import { OLD_SERVER, runRequest, TAKEN } from "./request-command.ts";

/** A right-to-left override, which printable() replaces. */
const BIDI = String.fromCharCode(0x202e);
type RequestOptions = Parameters<typeof runRequest>[0];
const URL_LINE = "https://fidant.test/s/abc#key";

/** A terminal for --check to read keys from; `raw` says whether it is in raw mode. */
function fakeKeys(setRawMode?: (raw: boolean) => void) {
  const stdin = Object.assign(new EventEmitter(), {
    raw: false,
    setRawMode(raw: boolean) {
      setRawMode?.(raw);
      stdin.raw = raw;
    },
    resume() {},
    pause() {},
  });
  return stdin;
}

/** One real turn of the event loop: the prompt's setImmediate and a settled answer. */
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** runRequest with a fake request and receiver that the test drives; with `keys`, as --check. */
function harness(waitMs = 60_000, stopEnds = true, keys?: ReturnType<typeof fakeKeys>) {
  const out: string[] = [];
  let err = "";
  const events = new EventEmitter();
  let finish: (end: ReceiverEnd) => void = () => {};
  let options: ReceiverOptions | undefined;
  let stops = 0;
  // The connection's, as in the receiver: its end and stop() abort it at once.
  let attempt = new AbortController();
  const code = runRequest({
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    folder: "/tmp/in",
    waitMs,
    upgrade: "upgrade it",
    io: {
      out: (line) => out.push(line),
      err: {
        write(text) {
          err += text;
        },
      },
    },
    events: events as unknown as Pick<NodeJS.Process, "on" | "off">,
    ...(keys && { keys: keys as unknown as NonNullable<RequestOptions["keys"]> }),
    create: async () =>
      ({ linkId: "abc", keys: {} as CryptoKeyPair, publicKey: "key", url: URL_LINE }) as never,
    receive(given) {
      options = given;
      const done = new Promise<ReceiverEnd>((resolve) => {
        finish = resolve;
      });
      return {
        done,
        stop() {
          stops += 1;
          attempt.abort();
          if (stopEnds) {
            finish({ type: "stopped" });
          }
          return done;
        },
      };
    },
  });
  const ready = async () => {
    while (!options) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  return {
    code,
    out,
    err: () => err,
    events,
    stops: () => stops,
    ready,
    emit: (event: ReceiverEvent) => options?.onEvent(event),
    finish: (end: ReceiverEnd) => finish(end),
    confirms: () => options?.confirm !== undefined,
    /** A new connection asks about `number`, and the question is on the screen. */
    async ask(t: TestContext, number: string) {
      attempt = new AbortController();
      const answer = options?.confirm?.(number, attempt.signal);
      t.mock.timers.tick(500);
      await turn();
      return { answer };
    },
    /** The connection ends, as when the server says that the sender left. */
    async leave() {
      attempt.abort();
      await turn();
    },
  };
}

test("prints the link, then the saved path only once the checksum matched", async () => {
  const h = harness();
  await h.ready();
  assert.deepEqual(h.out, [URL_LINE]);
  h.emit({ type: "waiting" });
  h.emit({ type: "waiting" });
  h.emit({ type: "sender-key", fingerprint: "F".repeat(22) });
  h.emit({ type: "offer", name: "a\x1b[2Jb.txt", size: 1000, from: `Eve${BIDI}` });
  for (let bytes = 0; bytes <= 1000; bytes += 50) {
    h.emit({ type: "progress", bytes });
  }
  h.finish({ type: "saved", path: "/tmp/in/a_b.txt" });
  assert.equal(await h.code, EXIT.delivered);
  assert.deepEqual(h.out, [URL_LINE, "/tmp/in/a_b.txt"]);
  const err = h.err();
  assert.equal(err.match(/Waiting for a sender/g)?.length, 1);
  assert.match(err, /Sender's key fingerprint: F{22}\n/);
  assert.match(err, /fidant submit/);
  assert.match(err, /File: a\?\[2Jb\.txt\n/, "the sender's name goes through printable()");
  assert.match(err, /From Eve\? \(not verified\)\n/);
  assert.equal(err.match(/Received /g)?.length, 10, "a line per 10 % step");
  assert.match(err, /Checksum matched\.\nSaved \/tmp\/in\/a_b\.txt\n$/);
  assert.ok(!err.includes("\x1b") && !err.includes(BIDI), "no escape or bidi control");
});

test("--wait stops the receiver and exits 124 when no file started arriving", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness(5000);
  await h.ready();
  t.mock.timers.tick(5000);
  assert.equal(await h.code, EXIT.timeout);
  assert.equal(h.stops(), 1);
  assert.match(h.err(), /Nobody submitted a file in time\.\n$/);
  assert.deepEqual(h.out, [URL_LINE]);
});

test("--wait stops at the accept and never cuts off a transfer under way", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness(5000);
  await h.ready();
  h.emit({ type: "sender-key", fingerprint: "F".repeat(22) });
  t.mock.timers.tick(10_000);
  h.emit({ type: "offer", name: "a.txt", size: 10, from: "" });
  assert.equal(h.stops(), 0);
  assert.doesNotMatch(h.err(), /From /, "no from line without one");
  h.finish({ type: "saved", path: "/tmp/in/a.txt" });
  assert.equal(await h.code, EXIT.delivered);
});

const DROPPED =
  "The connection to the sender dropped. Trying to continue the file for 2 minutes…\n";
const RELAY = "Waiting for the sender to allow our relay…\n";

/** The accept and a file of 1000 bytes, as the receiver reports them; then stderr starts over. */
function accepted(h: ReturnType<typeof harness>) {
  h.emit({ type: "waiting" });
  h.emit({ type: "sender-key", fingerprint: "F".repeat(22) });
  h.emit({ type: "offer", name: "a.txt", size: 1000, from: "" });
  h.emit({ type: "progress", bytes: 500 });
  const before = h.err().length;
  return () => h.err().slice(before);
}

test("each drop and each continued file is said once, and stdout is the same as without a drop", async () => {
  const h = harness();
  await h.ready();
  const err = accepted(h);
  for (const bytes of [500, 600]) {
    h.emit({ type: "dropped" });
    h.emit({ type: "waiting" });
    h.emit({ type: "waiting" });
    h.emit({ type: "resumed" });
    h.emit({ type: "progress", bytes });
  }
  h.emit({ type: "progress", bytes: 1000 });
  h.finish({ type: "saved", path: "/tmp/in/a.txt" });
  assert.equal(await h.code, EXIT.delivered);
  const CONTINUES = "Connected to the sender again. The file continues.\n";
  assert.equal(
    err(),
    `${DROPPED}${CONTINUES}${DROPPED}${CONTINUES}Received 600 B of 1.0 kB (60%)\n` +
      "Received 1.0 kB of 1.0 kB (100%)\nChecksum matched.\nSaved /tmp/in/a.txt\n",
  );
  assert.deepEqual(h.out, [URL_LINE, "/tmp/in/a.txt"]);
});

test("another file after a drop shows its own name, size and progress", async () => {
  const h = harness();
  await h.ready();
  const err = accepted(h);
  h.emit({ type: "dropped" });
  h.emit({ type: "offer", name: "b.txt", size: 100, from: "" });
  h.emit({ type: "progress", bytes: 10 });
  assert.equal(err(), `${DROPPED}File: b.txt\nSize: 100 B\nReceived 10 B of 100 B (10%)\n`);
  h.finish({ type: "stopped" });
  await h.code;
});

test("after a drop, the wait for the sender to allow our relay is said once, and again after the next", async () => {
  const h = harness();
  await h.ready();
  // Before the accept each connection may be another sender's.
  h.emit({ type: "relay-wait" });
  h.emit({ type: "relay-wait" });
  assert.equal(h.err(), RELAY + RELAY);
  const err = accepted(h);
  for (let drop = 0; drop < 2; drop++) {
    h.emit({ type: "dropped" });
    h.emit({ type: "relay-wait" });
    h.emit({ type: "relay-wait" });
  }
  assert.equal(err(), (DROPPED + RELAY).repeat(2));
  h.finish({ type: "stopped" });
  await h.code;
});

test("--wait stays off while the run waits for a sender that dropped", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness(5000);
  await h.ready();
  const err = accepted(h);
  h.emit({ type: "dropped" });
  h.emit({ type: "waiting" });
  h.emit({ type: "paired" });
  t.mock.timers.tick(10_000);
  assert.equal(h.stops(), 0);
  h.finish({ type: "error", problem: "lost" });
  assert.equal(await h.code, EXIT.error);
  assert.equal(err(), `${DROPPED}The connection to the sender was lost, so no file was saved.\n`);
  assert.deepEqual(h.out, [URL_LINE]);
});

const NUMBER = "482 913";
const ASKED = `Safety number: ${NUMBER}\nPress y if the sender sees the same number, n if it differs.\n`;
const WAITING = "Send this link to the sender. Waiting for a sender…\n";

test("without --check the receiver gets nothing to ask with", async () => {
  const h = harness();
  await h.ready();
  assert.equal(h.confirms(), false);
  h.finish({ type: "stopped" });
  await h.code;
});

for (const [key, same] of [
  ["y", true],
  ["n", false],
] as const) {
  test(`--check shows the number on stderr, and ${key} answers ${same}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const keys = fakeKeys();
    const h = harness(60_000, true, keys);
    await h.ready();
    const { answer } = await h.ask(t, NUMBER);
    assert.equal(keys.raw, true);
    keys.emit("data", Buffer.from(key));
    assert.equal(await answer, same);
    assert.equal(keys.raw, false);
    assert.equal(h.err(), ASKED);
    assert.equal(h.stops(), 0, "the receiver ends the run itself");
    assert.deepEqual(h.out, [URL_LINE]);
    h.finish({ type: "error", problem: "differs" });
    await h.code;
  });
}

test("Ctrl-C at the question exits 130 and says nothing about the sender", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const keys = fakeKeys();
  const h = harness(60_000, true, keys);
  await h.ready();
  await h.ask(t, NUMBER);
  keys.emit("data", Buffer.from("\x03"));
  assert.equal(h.stops(), 1, "stopped before the answer resolves, so it isn't read as differs");
  assert.equal(await h.code, 130);
  assert.equal(keys.raw, false);
  assert.equal(h.err(), ASKED);
});

test("a signal at the question gives the terminal back and says nothing about the sender", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const keys = fakeKeys();
  const h = harness(60_000, true, keys);
  await h.ready();
  await h.ask(t, NUMBER);
  h.events.emit("SIGTERM", "SIGTERM");
  assert.equal(keys.raw, false);
  assert.equal(await h.code, 143);
  assert.equal(h.err(), ASKED);
});

test("a terminal that won't go into raw mode ends the run with exit 1", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const keys = fakeKeys(() => {
    throw new Error("EIO");
  });
  const h = harness(60_000, true, keys);
  await h.ready();
  await h.ask(t, NUMBER);
  assert.equal(h.stops(), 1);
  assert.equal(await h.code, EXIT.error);
  assert.equal(h.err(), "The terminal can't be read, so the safety number can't be confirmed.\n");
});

test("a sender who leaves before an answer is said, and the next one is asked about", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const keys = fakeKeys();
  const h = harness(60_000, true, keys);
  await h.ready();
  h.emit({ type: "waiting" });
  const { answer } = await h.ask(t, NUMBER);
  await h.leave();
  assert.equal(await answer, false);
  assert.equal(keys.raw, false);
  h.emit({ type: "waiting" });
  h.emit({ type: "waiting" });
  const LEFT = `${WAITING}${ASKED}The sender disconnected before you answered.\n${WAITING}`;
  assert.equal(h.err(), LEFT);
  const next = await h.ask(t, NUMBER);
  keys.emit("data", Buffer.from("y"));
  assert.equal(await next.answer, true);
  // After an answer, a sender who leaves and comes back is no news.
  await h.leave();
  h.emit({ type: "waiting" });
  assert.equal(h.err(), `${LEFT}${ASKED}`);
  h.finish({ type: "stopped" });
  await h.code;
});

test("--wait starts a full window at each question", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const keys = fakeKeys();
  const h = harness(5000, true, keys);
  await h.ready();
  t.mock.timers.tick(4000);
  await h.ask(t, NUMBER);
  t.mock.timers.tick(4400);
  assert.equal(h.stops(), 0, "4.9 s into the question's own window");
  await h.leave();
  await h.ask(t, NUMBER);
  t.mock.timers.tick(4400);
  assert.equal(h.stops(), 0);
  t.mock.timers.tick(100);
  assert.equal(h.stops(), 1);
  assert.equal(keys.raw, false);
  assert.equal(await h.code, EXIT.timeout);
  assert.match(h.err(), /\nNo safety number was confirmed in time, so nothing was saved\.\n$/);
  assert.doesNotMatch(h.err(), /disconnected|Nobody/);
});

test("--wait runs on when the run waits for a sender again, with or without a question before", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const keys of [undefined, fakeKeys()]) {
    const h = harness(5000, true, keys);
    await h.ready();
    h.emit({ type: "waiting" });
    h.emit({ type: "paired" });
    if (keys) {
      t.mock.timers.tick(4000);
      // 500 ms into the question's own window.
      await h.ask(t, NUMBER);
      await h.leave();
    } else {
      t.mock.timers.tick(500);
    }
    h.emit({ type: "waiting" });
    h.emit({ type: "paired" });
    t.mock.timers.tick(4400);
    assert.equal(h.stops(), 0);
    t.mock.timers.tick(100);
    assert.equal(h.stops(), 1);
    assert.equal(await h.code, EXIT.timeout);
  }
});

test("--wait that runs out at the first question doesn't say that nobody came", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness(5000, true, fakeKeys());
  await h.ready();
  await h.ask(t, NUMBER);
  t.mock.timers.tick(4500);
  assert.equal(await h.code, EXIT.timeout);
  assert.equal(h.err(), `${ASKED}No safety number was confirmed in time, so nothing was saved.\n`);
});

test("--wait runs on after a match until the accept", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const accepted of [false, true]) {
    const keys = fakeKeys();
    const h = harness(5000, true, keys);
    await h.ready();
    const { answer } = await h.ask(t, NUMBER);
    keys.emit("data", Buffer.from("y"));
    assert.equal(await answer, true);
    if (accepted) {
      h.emit({ type: "sender-key", fingerprint: "F".repeat(22) });
    }
    t.mock.timers.tick(5000);
    assert.equal(h.stops(), accepted ? 0 : 1);
    if (accepted) {
      h.finish({ type: "saved", path: "/tmp/in/a.txt" });
    }
    assert.equal(await h.code, accepted ? EXIT.delivered : EXIT.timeout);
    if (!accepted) {
      assert.equal(h.err(), `${ASKED}The sender didn't submit a file in time.\n`);
    }
  }
});

for (const [signal, exit] of [
  ["SIGHUP", 129],
  ["SIGINT", 130],
  ["SIGTERM", 143],
] as const) {
  for (const dropped of [false, true]) {
    const when = dropped ? " while the run waits for a sender that dropped" : "";
    test(`${signal} stops the receiver and exits ${exit}${when}`, async () => {
      const h = harness();
      await h.ready();
      if (dropped) {
        accepted(h);
        h.emit({ type: "dropped" });
        h.emit({ type: "waiting" });
      }
      h.events.emit(signal, signal);
      assert.equal(await h.code, exit);
      // Which removes the part (receiver.test.ts).
      assert.equal(h.stops(), 1);
      assert.equal(h.events.listenerCount(signal), 0);
      assert.deepEqual(h.out, [URL_LINE]);
    });
  }
}

test("a second signal while the receiver winds down is ignored, and the first one's code wins", async () => {
  const h = harness(60_000, false);
  await h.ready();
  h.events.emit("SIGINT", "SIGINT");
  h.events.emit("SIGTERM", "SIGTERM");
  h.events.emit("SIGINT", "SIGINT");
  assert.ok(h.stops() >= 1);
  for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"]) {
    assert.equal(h.events.listenerCount(signal), 1, `${signal} still has our listener`);
  }
  h.finish({ type: "stopped" });
  assert.equal(await h.code, 130);
  assert.equal(h.events.listenerCount("SIGINT"), 0);
});

for (const [end, exit, words] of [
  [{ type: "failed", reason: "mismatch" }, EXIT.failed, /doesn't match this request/],
  [{ type: "failed", reason: "checksum" }, EXIT.failed, /checksum did not match/],
  [{ type: "failed", reason: "invalid" }, EXIT.failed, /isn't valid/],
  [{ type: "failed", reason: "outdated" }, EXIT.failed, /older than the sender's; upgrade it\./],
  [{ type: "failed", reason: "peer-outdated" }, EXIT.failed, /reload or upgrade/],
  [{ type: "failed", reason: "too-big" }, EXIT.failed, /more than 32 MiB/],
  [{ type: "failed", reason: "too-slow" }, EXIT.failed, /took too long/],
  [{ type: "error", problem: "old-server" }, EXIT.error, OLD_SERVER],
  [{ type: "error", problem: "taken" }, EXIT.error, TAKEN],
  [{ type: "error", problem: "bad-key" }, EXIT.error, /The sender's key didn't work\./],
  [
    { type: "error", problem: "differs" },
    EXIT.error,
    "The safety numbers differ, so nothing was saved. Run fidant request again for a new link.\n",
  ],
  [{ type: "error", problem: "lost" }, EXIT.error, /was lost, so no file was saved\.\n$/],
  [{ type: "error", problem: "save" }, EXIT.error, /couldn't be saved/],
  [{ type: "error", problem: "name" }, EXIT.error, /under its name/],
  [{ type: "error", problem: "check" }, EXIT.error, /turned on their own safety number check/],
  [{ type: "error", problem: "server" }, EXIT.error, /server/],
] as const) {
  test(`${JSON.stringify(end)} exits ${exit} with no second stdout line`, async () => {
    const h = harness();
    await h.ready();
    h.finish(end as ReceiverEnd);
    assert.equal(await h.code, exit);
    assert.deepEqual(h.out, [URL_LINE]);
    if (typeof words === "string") {
      assert.ok(h.err().includes(words));
    } else {
      assert.match(h.err(), words);
    }
  });
}

/** runRequest with --group on the real collector, with receivers that the test drives. */
async function groupHarness(waitMs = 60_000) {
  const out: string[] = [];
  let err = "";
  const events = new EventEmitter();
  type Run = {
    emit(event: ReceiverEvent): void;
    /** Pairs, so the next receiver parks, and accepts a file. */
    accept(name: string, size?: number): void;
    /** Ends the receiver; `saved` is told first, as receiver.ts does. */
    finish(end: ReceiverEnd): Promise<void>;
  };
  const runs: Run[] = [];
  const code = runRequest({
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    folder: "/tmp/in",
    waitMs,
    group: true,
    upgrade: "upgrade it",
    io: {
      out: (line) => out.push(line),
      err: {
        write(text) {
          err += text;
        },
      },
    },
    events: events as unknown as Pick<NodeJS.Process, "on" | "off">,
    create: async () =>
      ({ linkId: "abc", keys: {} as CryptoKeyPair, publicKey: "key", url: URL_LINE }) as never,
    receive({ onEvent, group }) {
      assert.equal(group, true);
      const { promise: done, resolve } = Promise.withResolvers<ReceiverEnd>();
      runs.push({
        emit: onEvent,
        accept(name, size = 1000) {
          onEvent({ type: "paired" });
          onEvent({ type: "sender-key", fingerprint: name.charAt(0).repeat(22) });
          onEvent({ type: "offer", name, size, from: "" });
        },
        async finish(end) {
          if (end.type === "saved") {
            onEvent(end);
          }
          resolve(end);
          await settled();
        },
      });
      queueMicrotask(() => onEvent({ type: "waiting" }));
      return {
        done,
        stop() {
          resolve({ type: "stopped" });
          return done;
        },
      };
    },
  });
  await settled();
  return { code, out, err: () => err, events, runs, run: (at: number) => runs[at] as Run };
}

/** Lets every pending promise callback run. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

test("--group numbers each submission at its accept and prints each path once, as it is saved", async () => {
  const h = await groupHarness();
  assert.deepEqual(h.out, [URL_LINE]);
  h.run(0).accept(`a\x1b[2J${BIDI}.txt`);
  await settled();
  h.run(1).emit({ type: "relay-wait" });
  h.run(1).accept("b.txt");
  h.run(1).emit({ type: "progress", bytes: 500 });
  h.run(0).emit({ type: "progress", bytes: 1000 });
  await h.run(1).finish({ type: "saved", path: "/tmp/in/b.txt" });
  assert.deepEqual(h.out, [URL_LINE, "/tmp/in/b.txt"], "at once, while another is under way");
  await h.run(0).finish({ type: "saved", path: "/tmp/in/a.txt" });
  h.events.emit("SIGTERM", "SIGTERM");
  assert.equal(await h.code, 143, "a signal wins, with the saved files kept");
  assert.deepEqual(h.out, [URL_LINE, "/tmp/in/b.txt", "/tmp/in/a.txt"]);
  assert.equal(h.events.listenerCount("SIGTERM"), 0);
  assert.deepEqual(h.err().split("\n").slice(2), [
    `Submission 1: Sender's key fingerprint: ${"a".repeat(22)}`,
    "Submission 1: File: a?[2J?.txt",
    "Submission 1: Size: 1.0 kB",
    "Waiting for the sender to allow our relay…",
    `Submission 2: Sender's key fingerprint: ${"b".repeat(22)}`,
    "Submission 2: File: b.txt",
    "Submission 2: Size: 1.0 kB",
    "Submission 2: Received 500 B of 1.0 kB (50%)",
    "Submission 1: Received 1.0 kB of 1.0 kB (100%)",
    "Submission 2: Checksum matched.",
    "Submission 2: Saved /tmp/in/b.txt",
    "Submission 1: Checksum matched.",
    "Submission 1: Saved /tmp/in/a.txt",
    "Saved 2 files.",
    "",
  ]);
  assert.equal(h.err().match(/Waiting for a sender/g)?.length, 1, "once, not per receiver");
});

test("--group exits 0 when --wait runs out with a file saved, and an accept doesn't stop the timer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await groupHarness(5000);
  h.run(0).accept("a.txt");
  await h.run(0).finish({ type: "saved", path: "/tmp/in/a.txt" });
  h.run(1).accept("b.txt");
  t.mock.timers.tick(5000);
  await settled();
  assert.equal(h.runs.length, 3, "nothing more parks");
  await h.run(1).finish({ type: "failed", reason: "checksum" });
  assert.equal(await h.code, EXIT.delivered, "a failed submission doesn't decide the code");
  assert.deepEqual(h.out, [URL_LINE, "/tmp/in/a.txt"]);
  assert.match(h.err(), /Submission 2: The checksum did not match.*\nSaved 1 file\.\n$/);
});

test("--group exits 124 when --wait runs out with no file saved, even after a failed submission", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await groupHarness(5000);
  h.run(0).accept("a.txt");
  await h.run(0).finish({ type: "error", problem: "lost" });
  t.mock.timers.tick(5000);
  assert.equal(await h.code, EXIT.timeout);
  assert.deepEqual(h.out, [URL_LINE]);
  assert.match(
    h.err(),
    /Submission 1: The connection to the sender was lost.*\nNo file was saved in time\.\n$/,
  );
});

test("--group says when an accepted transfer is cut off after --wait and the extra time", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await groupHarness(5000);
  h.run(0).accept("a.txt");
  t.mock.timers.tick(5000);
  await settled();
  assert.doesNotMatch(h.err(), /Submission 1: Stopped/);
  t.mock.timers.tick(300_000);
  assert.equal(await h.code, EXIT.timeout);
  assert.match(
    h.err(),
    /Submission 1: Stopped before the whole file arrived.*\nNo file was saved in time\./,
  );
});

test("--group before an accept prints only the failures that tell something, with no number", async () => {
  for (const [end, words] of [
    [{ type: "error", problem: "lost" }, undefined],
    [{ type: "error", problem: "server" }, /^The server didn't pair a sender/],
    [{ type: "failed", reason: "too-big" }, /^The sender offered more than 32 MiB/],
    [{ type: "failed", reason: "too-slow" }, /^The sender took too long/],
    [{ type: "failed", reason: "outdated" }, /^This CLI is older than the sender's; upgrade it\./],
    [{ type: "failed", reason: "peer-outdated" }, /^The sender's page or CLI is older/],
    [{ type: "error", problem: "bad-key" }, /^The sender's key didn't work\./],
    [{ type: "error", problem: "check" }, /^The sender turned on their own safety number check/],
  ] as const) {
    const h = await groupHarness();
    const before = h.err();
    h.run(0).emit({ type: "paired" });
    await h.run(0).finish(end);
    const said = h.err().slice(before.length);
    if (words) {
      assert.match(said, words);
      assert.equal(said.split("\n").length, 2);
    } else {
      assert.equal(said, "", JSON.stringify(end));
    }
    h.events.emit("SIGINT", "SIGINT");
    assert.equal(await h.code, 130);
    assert.equal(h.err(), before + said, "a stopped receiver that had no file says nothing");
  }
});

test("--group says once that the server pairs no sender, however often it refuses", async () => {
  const h = await groupHarness();
  for (const at of [0, 1]) {
    h.run(at).emit({ type: "paired" });
    await h.run(at).finish({ type: "error", problem: "server" });
  }
  assert.equal(h.err().match(/The server didn't pair a sender/g)?.length, 1);
  h.events.emit("SIGINT", "SIGINT");
  assert.equal(await h.code, 130);
});

test("--group exits 1 on a server or a folder that can't go on, and says why once", async () => {
  const old = await groupHarness();
  await old.run(0).finish({ type: "error", problem: "old-server" });
  assert.equal(await old.code, EXIT.error);
  assert.equal(old.err().split(OLD_SERVER).length, 2);

  const full = await groupHarness();
  full.run(0).accept("a.txt");
  await full.run(0).finish({ type: "saved", path: "/tmp/in/a.txt" });
  full.run(1).accept("b.txt");
  await full.run(1).finish({ type: "error", problem: "save" });
  assert.equal(await full.code, EXIT.error);
  assert.deepEqual(full.out, [URL_LINE, "/tmp/in/a.txt"]);
  assert.match(
    full.err(),
    /\nSubmission 2: The folder or disk can't take the file.*\nSaved 1 file\.\n$/,
  );
});

test("--group exits 0 and says so once the link is full", async () => {
  const h = await groupHarness();
  for (let at = 0; at < 100; at++) {
    h.run(at).accept("a.txt");
    await h.run(at).finish({ type: "saved", path: `/tmp/in/${at}.txt` });
  }
  assert.equal(await h.code, EXIT.delivered);
  assert.equal(h.out.length, 101);
  assert.match(h.err(), /\nSaved 100 files\.\nThe link is full: .*100 files.*512 MiB.*\n$/);
});
