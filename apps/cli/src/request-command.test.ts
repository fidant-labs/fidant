import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { constants } from "node:os";
import { type TestContext, test } from "node:test";
import { EXIT, SIGNAL_EXIT } from "./exit-codes.ts";
import {
  REQUEST_FORM,
  type ReceiverEnd,
  type ReceiverEvent,
  type ReceiverOptions,
  SECRET_FORM,
} from "./receiver.ts";
import { OLD_SERVER, reporter, runRequest, TAKEN } from "./request-command.ts";

/** A right-to-left override, which printable() replaces. */
const BIDI = String.fromCharCode(0x202e);
type RequestOptions = Parameters<typeof runRequest>[0];
const URL_LINE = "https://fidant.test/s/abc#key";
/** A system error as Node throws it; its message can hold a path. */
const systemError = (code: "ENOSPC" | "EACCES") =>
  Object.assign(new Error(`${code}: open '/tmp/in/a.txt'`), {
    code,
    errno: -constants.errno[code],
  });
const FULL = systemError("ENOSPC");
const DENIED = systemError("EACCES");
const FINGERPRINT = "F".repeat(22);

/** What a run asks for and where it goes: files or a secret it saves, or a secret it shows. */
type Answer = Pick<
  RequestOptions,
  "secret" | "fields" | "showTexts" | "folder" | "maxSize" | "stopAfter" | "from" | "group"
>;
const FILE: Answer = { folder: "/tmp/in" };
const SAVE_SECRET: Answer = { secret: true, folder: "/tmp/in" };
const SHOW_SECRET: Answer = { secret: true, folder: undefined };
const TEXT = { kind: "text", label: "IBAN" } as const;
const PICK = { kind: "choice", label: "Size", multi: false, options: ["S", "M"] } as const;
/** A form of each kind, which is saved unless `showTexts` says that its text and pick are shown. */
const MIXED: Answer = {
  folder: "/tmp/in",
  fields: [{ ...TEXT }, { kind: "file", label: "ID" }, { ...PICK, options: [...PICK.options] }],
};

/** A terminal to read keys from; `raw` says whether it is in raw mode. */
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

/**
 * runRequest with a fake request and receiver that the test drives. With `keys` it asks on that
 * terminal as `questions` says, by default as `--check -y` does.
 */
function harness(
  waitMs = 60_000,
  stopEnds = true,
  keys?: ReturnType<typeof fakeKeys>,
  questions = { check: true, file: false },
  answer = FILE,
) {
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
    relayUrls: ["turn:relay.test:3478"],
    ...answer,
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
    ...(keys && {
      prompt: {
        keys: keys as unknown as NonNullable<RequestOptions["prompt"]>["keys"],
        ...questions,
      },
    }),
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
  /** Puts a question to the run on the open connection, or on a new one, until it is on the screen. */
  const question = async (
    t: TestContext,
    put: (signal: AbortSignal) => Promise<boolean> | undefined,
  ) => {
    if (attempt.signal.aborted) {
      attempt = new AbortController();
    }
    const answer = put(attempt.signal);
    t.mock.timers.tick(500);
    await turn();
    return { answer };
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
    asks: () => options?.ask !== undefined,
    options: () => options,
    /** A connection asks about `number`. */
    ask: (t: TestContext, number: string) =>
      question(t, (signal) => options?.confirm?.(number, signal)),
    /** The sender offers a file. */
    offer: (t: TestContext, from = "Anna") =>
      question(t, (signal) =>
        options?.ask?.({ fingerprint: FINGERPRINT, size: 300_000, from }, signal),
      ),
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
  h.emit({
    type: "offer",
    files: [{ name: "a\x1b[2Jb.txt", size: 1000 }],
    size: 1000,
    from: `Eve${BIDI}`,
  });
  for (let bytes = 0; bytes <= 1000; bytes += 50) {
    h.emit({ type: "progress", bytes });
  }
  h.finish({ type: "saved", paths: ["/tmp/in/a_b.txt"] });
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

test("a transfer's or an answer's quarantine warning doesn't count the files, which a text may be one of", () => {
  for (const thing of ["transfer", "answer"] as const) {
    const lines: string[] = [];
    reporter((line) => lines.push(line), { thing })({
      type: "offer",
      files: [{ name: "a.txt", size: 10 }],
      size: 10,
      from: "",
      unmarked: true,
    });
    assert.deepEqual(lines.slice(-1), [
      "macOS's quarantine mark couldn't be set on everything that was saved, so macOS won't check it all when you first open it.",
    ]);
  }
});

test("a form with a text says that nobody submitted an answer, and without a file what one can hold", {
  timeout: 10_000,
}, async (t) => {
  const answer: Answer = { folder: "/tmp/in", fields: [{ ...TEXT }] };
  const large = harness(5000, true, undefined, undefined, answer);
  await large.ready();
  large.finish({ type: "failed", reason: "too-big" });
  assert.equal(await large.code, EXIT.failed);
  assert.equal(
    large.err(),
    "The sender offered more than an answer can hold, so the CLI declined it.\n",
  );
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const late = harness(5000, true, undefined, undefined, answer);
  await late.ready();
  t.mock.timers.tick(5000);
  assert.equal(await late.code, EXIT.timeout);
  assert.equal(late.err(), "Nobody submitted an answer in time.\n");
});

test("a file that macOS's quarantine mark couldn't be set on is said once", async () => {
  const offer: ReceiverEvent = {
    type: "offer",
    files: [{ name: "a.txt", size: 10 }],
    size: 10,
    from: "",
  };
  const line =
    "macOS's quarantine mark couldn't be set on this file, so macOS won't check it when you first open it.\n";
  for (const unmarked of [false, true]) {
    const h = harness();
    await h.ready();
    h.emit({ ...offer, ...(unmarked && { unmarked }) });
    h.emit({ type: "progress", bytes: 10 });
    h.finish({ type: "saved", paths: ["/tmp/in/a.txt"] });
    assert.equal(await h.code, EXIT.delivered);
    assert.equal(h.err().split(line).length, unmarked ? 2 : 1);
  }
  const several = harness(60_000, true, undefined, undefined, CONTRACT_AND_ID);
  await several.ready();
  several.emit({
    ...offer,
    files: [
      { name: "a.txt", size: 4 },
      { name: "b.txt", size: 6 },
    ],
    unmarked: true,
  });
  assert.ok(
    several
      .err()
      .endsWith(
        "\nmacOS's quarantine mark couldn't be set on every file, so macOS won't check them all when you first open them.\n",
      ),
  );
  several.events.emit("SIGINT", "SIGINT");
  await several.code;
  const group = await groupHarness();
  group.run(0).emit({ type: "paired" });
  group.run(0).emit({ type: "sender-key", fingerprint: "F".repeat(22) });
  group.run(0).emit({ ...offer, unmarked: true });
  assert.ok(group.err().endsWith(`\nSubmission 1: ${line}`));
  group.events.emit("SIGINT", "SIGINT");
  await group.code;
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
  h.emit({ type: "offer", files: [{ name: "a.txt", size: 10 }], size: 10, from: "" });
  assert.equal(h.stops(), 0);
  assert.doesNotMatch(h.err(), /From /, "no from line without one");
  h.finish({ type: "saved", paths: ["/tmp/in/a.txt"] });
  assert.equal(await h.code, EXIT.delivered);
});

const DROPPED =
  "The connection to the sender dropped. Trying to continue the file for 2 minutes…\n";
const RELAY =
  "Waiting for the sender to allow our relay…\nThey must have their page open and answer there. fidant submit can't ask them: they have to run it again with --relay. If this run has ended by then, start a new one and send them its link.\n";
const RELAY_LONG = "No answer yet. Contact the sender and ask them to check their page or CLI.\n";

/** The accept and a file of 1000 bytes, as the receiver reports them; then stderr starts over. */
function accepted(h: ReturnType<typeof harness>) {
  h.emit({ type: "waiting" });
  h.emit({ type: "sender-key", fingerprint: "F".repeat(22) });
  h.emit({ type: "offer", files: [{ name: "a.txt", size: 1000 }], size: 1000, from: "" });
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
  h.finish({ type: "saved", paths: ["/tmp/in/a.txt"] });
  assert.equal(await h.code, EXIT.delivered);
  const CONTINUES = "Connected to the sender again. The file continues.\n";
  assert.equal(
    err(),
    `${DROPPED}${CONTINUES}${DROPPED}${CONTINUES}Received 600 B of 1.0 kB (60%)\n` +
      "Received 1.0 kB of 1.0 kB (100%)\nChecksum matched.\nSaved /tmp/in/a.txt\n",
  );
  assert.deepEqual(h.out, [URL_LINE, "/tmp/in/a.txt"]);
});

test("a drop and a continued secret are said of the secret", async () => {
  const h = harness(undefined, undefined, undefined, undefined, SHOW_SECRET);
  await h.ready();
  const before = h.err().length;
  h.emit({ type: "dropped" });
  h.emit({ type: "resumed" });
  assert.equal(
    h.err().slice(before),
    "The connection to the sender dropped. Trying to continue the secret for 2 minutes…\n" +
      "Connected to the sender again. The secret continues.\n",
  );
  h.finish({ type: "stopped" });
  await h.code;
});

test("another file after a drop shows its own name, size and progress", async () => {
  const h = harness();
  await h.ready();
  const err = accepted(h);
  h.emit({ type: "dropped" });
  h.emit({ type: "offer", files: [{ name: "b.txt", size: 100 }], size: 100, from: "" });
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
  h.emit({ type: "relay-wait-long" });
  h.emit({ type: "relay-wait" });
  h.emit({ type: "relay-wait-long" });
  assert.equal(h.err(), (RELAY + RELAY_LONG).repeat(2));
  const err = accepted(h);
  for (let drop = 0; drop < 2; drop++) {
    h.emit({ type: "dropped" });
    h.emit({ type: "relay-wait" });
    h.emit({ type: "relay-wait-long" });
    h.emit({ type: "relay-wait" });
    h.emit({ type: "relay-wait-long" });
  }
  assert.equal(err(), (DROPPED + RELAY + RELAY_LONG).repeat(2));
  assert.deepEqual(h.out, [URL_LINE]);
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

test("a server that can't be reached is said once per outage, and so is its return", async () => {
  const lost = "Lost the server. Reconnecting…\n";
  const back = "Reconnected to the server.\n";
  const h = harness();
  await h.ready();
  h.emit({ type: "server-lost" });
  h.emit({ type: "server-back" });
  h.emit({ type: "waiting" });
  assert.equal(h.err(), `${lost}${back}${WAITING}`);
  h.finish({ type: "stopped" });
  await h.code;

  // A group's receivers share the server, so the second one says nothing new.
  const group = await groupHarness();
  group.run(0).emit({ type: "paired" });
  await settled();
  const before = group.err();
  group.run(0).emit({ type: "server-lost" });
  group.run(1).emit({ type: "server-lost" });
  group.run(1).emit({ type: "server-back" });
  group.run(0).emit({ type: "server-back" });
  assert.equal(group.err(), `${before}${lost}${back}`);
  group.events.emit("SIGINT", "SIGINT");
  await group.code;
});

test("a socket that hangs is said after 10 s, also while another receiver of the group is done", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const lost = "Lost the server. Reconnecting…\n";
  const h = harness();
  await h.ready();
  h.emit({ type: "server-connecting" });
  t.mock.timers.tick(9999);
  assert.equal(h.err(), "");
  t.mock.timers.tick(1);
  assert.equal(h.err(), lost);
  h.finish({ type: "stopped" });
  await h.code;

  const group = await groupHarness();
  group.run(0).emit({ type: "paired" });
  await settled();
  const before = group.err();
  group.run(1).emit({ type: "server-connecting" });
  group.run(0).emit({ type: "server-done" });
  t.mock.timers.tick(10_000);
  assert.equal(group.err(), `${before}${lost}`);
  group.events.emit("SIGINT", "SIGINT");
  await group.code;
});

test("a group says that the server is back once no receiver is without it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const lost = "Lost the server. Reconnecting…\n";
  const back = "Reconnected to the server.\n";
  const group = await groupHarness();
  group.run(0).emit({ type: "paired" });
  await settled();
  let before = group.err().length;
  const emit = (at: number, type: "connecting" | "lost" | "back" | "done") =>
    group.run(at).emit({ type: `server-${type}` });
  const says = (text: string, why: string) => {
    assert.equal(group.err().slice(before), text, why);
    before = group.err().length;
  };

  for (const end of ["back", "done"] as const) {
    emit(0, "connecting");
    emit(0, end);
    t.mock.timers.tick(10_000);
    says("", `${end} before 10 s`);
  }

  emit(0, "connecting");
  emit(1, "connecting");
  t.mock.timers.tick(10_000);
  says(lost, "both hang");
  emit(0, "back");
  says("", "the other still hangs");
  emit(1, "back");
  says(back, "both are back");

  emit(0, "lost");
  emit(1, "lost");
  emit(1, "back");
  says(lost, "the other is still without it after a drop");
  emit(0, "done");
  says(back, "the one left has it");

  emit(0, "lost");
  emit(1, "lost");
  emit(0, "done");
  emit(1, "done");
  says(lost, "nobody reached it");
  emit(1, "connecting");
  emit(1, "back");
  says(back, "the next one reached it");

  emit(0, "connecting");
  t.mock.timers.tick(10_000);
  says(lost, "one hangs");
  emit(1, "back");
  emit(1, "done");
  emit(0, "done");
  says("", "the one that reached it needs it no more, and the other never did");
  emit(0, "back");
  says(back, "one reached it");

  emit(1, "lost");
  says(lost, "the other dropped");
  emit(1, "done");
  says(back, "the one left had it all along");

  group.events.emit("SIGINT", "SIGINT");
  await group.code;
});

const NUMBER = "482 913";
const ASKED = `Safety number: ${NUMBER}\nPress y if the sender sees the same number, n if it differs.\n`;
const WAITING = "Send this link to the sender. Waiting for a sender…\n";
const KEY_LINES = `Sender's key fingerprint: ${FINGERPRINT}\nCompare it with the one the sender's fidant submit or request page shows.\n`;
const SAVE = "Press y to save the file, n to decline it.\n";
const OFFERED = `${KEY_LINES}Offered: at most 300 kB from Anna (not verified)\n${SAVE}`;
const LEFT = "The sender disconnected before you answered.\n";

test("the receiver gets only the questions the run asks", async () => {
  for (const [questions, asked] of [
    [undefined, [false, false]],
    [{ check: true, file: false }, [true, false]],
    [{ check: false, file: true }, [false, true]],
    [{ check: true, file: true }, [true, true]],
  ] as const) {
    const h = harness(60_000, true, questions && fakeKeys(), questions);
    await h.ready();
    assert.deepEqual([h.confirms(), h.asks()], asked);
    h.finish({ type: "stopped" });
    await h.code;
  }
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

test("a terminal that can't be read at the number ends the run with exit 1", async (t) => {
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
  const before = WAITING + ASKED + LEFT + WAITING;
  assert.equal(h.err(), before);
  const next = await h.ask(t, NUMBER);
  keys.emit("data", Buffer.from("y"));
  assert.equal(await next.answer, true);
  // After an answer, a sender who leaves and comes back is no news.
  await h.leave();
  h.emit({ type: "waiting" });
  assert.equal(h.err(), before + ASKED);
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
      h.finish({ type: "saved", paths: ["/tmp/in/a.txt"] });
    }
    assert.equal(await h.code, accepted ? EXIT.delivered : EXIT.timeout);
    if (!accepted) {
      assert.equal(h.err(), `${ASKED}The sender didn't submit a file in time.\n`);
    }
  }
});

/** A run that asks about the file, and with `check` about the number first. */
async function askingHarness(
  t: TestContext,
  { waitMs = 60_000, check = false, answer = FILE } = {},
) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const keys = fakeKeys();
  const h = harness(waitMs, true, keys, { check, file: true }, answer);
  await h.ready();
  return { h, keys };
}

/** The receiver takes the file, from its name on. SAVED is what the run says about it. */
function save(h: ReturnType<typeof harness>) {
  h.emit({ type: "offer", files: [{ name: "a.txt", size: 10 }], size: 10, from: "Anna" });
  h.emit({ type: "progress", bytes: 10 });
  h.finish({ type: "saved", paths: ["/tmp/in/a.txt"] });
}
const SAVED =
  "File: a.txt\nSize: 10 B\nFrom Anna (not verified)\nReceived 10 B of 10 B (100%)\nChecksum matched.\nSaved /tmp/in/a.txt\n";

test("a run that doesn't ask prints what it did before and never touches stdin", async (t) => {
  const stdin = t.mock.getter(process, "stdin", () => assert.fail("stdin was touched"));
  const h = harness();
  await h.ready();
  h.emit({ type: "waiting" });
  h.emit({ type: "sender-key", fingerprint: FINGERPRINT });
  save(h);
  assert.equal(await h.code, EXIT.delivered);
  assert.equal(h.err(), WAITING + KEY_LINES + SAVED);
  assert.deepEqual(h.out, [URL_LINE, "/tmp/in/a.txt"]);
  assert.equal(stdin.mock.callCount(), 0);
});

test("y to the offer saves the file, without the fingerprint again, and stops --wait", async (t) => {
  const { h, keys } = await askingHarness(t, { waitMs: 5000 });
  h.emit({ type: "waiting" });
  const { answer } = await h.offer(t);
  assert.equal(h.err(), WAITING + OFFERED);
  assert.equal(keys.raw, true);
  assert.deepEqual(h.out, [URL_LINE]);
  for (const other of ["x", "\r", "Y", "yy"]) {
    keys.emit("data", Buffer.from(other));
  }
  assert.equal(keys.raw, true, "no other key answers");
  keys.emit("data", Buffer.from("y"));
  assert.equal(await answer, true);
  assert.equal(keys.raw, false);
  h.emit({ type: "sender-key", fingerprint: FINGERPRINT });
  t.mock.timers.tick(10_000);
  assert.equal(h.stops(), 0);
  save(h);
  assert.equal(await h.code, EXIT.delivered);
  assert.equal(h.err(), WAITING + OFFERED + SAVED);
  assert.deepEqual(h.out, [URL_LINE, "/tmp/in/a.txt"]);
});

test("the offer's from is made printable, and left out when the sender gave none", async (t) => {
  for (const [from, line] of [
    [`Eve\x1b[2J\n${BIDI}`, "Offered: at most 300 kB from Eve?[2J?? (not verified)\n"],
    ["", "Offered: at most 300 kB\n"],
  ] as const) {
    const { h } = await askingHarness(t);
    await h.offer(t, from);
    assert.equal(h.err(), KEY_LINES + line + SAVE);
    h.finish({ type: "stopped" });
    await h.code;
    t.mock.timers.reset();
  }
});

test("n to the offer answers false and leaves the end to the receiver, which exits 20", async (t) => {
  const { h, keys } = await askingHarness(t);
  const { answer } = await h.offer(t);
  keys.emit("data", Buffer.from("n"));
  assert.equal(await answer, false);
  assert.equal(keys.raw, false);
  assert.equal(h.stops(), 0, "DECLINE must go out");
  h.finish({ type: "declined" });
  assert.equal(await h.code, EXIT.declined);
  assert.equal(
    h.err(),
    `${OFFERED}You declined the file, so nothing was saved. Run fidant request again for a new link.\n`,
  );
  assert.deepEqual(h.out, [URL_LINE]);
});

test("Ctrl-C at the offer stops the receiver before the answer, so it isn't a decline", async (t) => {
  const { h, keys } = await askingHarness(t);
  const { answer } = await h.offer(t);
  keys.emit("data", Buffer.from("\x03"));
  assert.equal(h.stops(), 1);
  assert.equal(await answer, false);
  assert.equal(await h.code, 130);
  assert.equal(keys.raw, false);
  assert.equal(h.err(), OFFERED);
});

for (const [signal, exit] of [
  ["SIGHUP", 129],
  ["SIGINT", 130],
  ["SIGQUIT", 131],
  ["SIGTERM", 143],
] as const) {
  test(`${signal} at the offer gives the terminal back and exits ${exit}`, async (t) => {
    const { h, keys } = await askingHarness(t);
    await h.offer(t);
    h.events.emit(signal, signal);
    assert.equal(keys.raw, false);
    assert.equal(await h.code, exit);
    assert.equal(h.err(), OFFERED);
  });
}

test("a terminal that can't be read at the offer stops the receiver and names -y", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const keys = fakeKeys(() => {
    throw new Error("EIO");
  });
  const h = harness(60_000, true, keys, { check: false, file: true });
  await h.ready();
  const { answer } = await h.offer(t);
  assert.equal(h.stops(), 1, "before the answer resolves, so it isn't a decline");
  assert.equal(await answer, false);
  assert.equal(await h.code, EXIT.error);
  assert.equal(
    h.err(),
    "The terminal can't be read, so nobody can accept the file. Use -y to save it without asking.\n",
  );
});

test("a sender who leaves before the offer is answered is said, and the next offer is asked about", async (t) => {
  const { h, keys } = await askingHarness(t);
  h.emit({ type: "waiting" });
  const { answer } = await h.offer(t);
  await h.leave();
  assert.equal(await answer, false);
  assert.equal(keys.raw, false);
  h.emit({ type: "waiting" });
  const next = await h.offer(t);
  assert.equal(h.err(), WAITING + OFFERED + LEFT + WAITING + OFFERED);
  keys.emit("data", Buffer.from("y"));
  assert.equal(await next.answer, true);
  h.emit({ type: "sender-key", fingerprint: FINGERPRINT });
  save(h);
  assert.equal(await h.code, EXIT.delivered);
});

test("--wait starts a full window at each offer, and its end says that no file was accepted", async (t) => {
  for (const leaves of [false, true]) {
    const { h, keys } = await askingHarness(t, { waitMs: 5000 });
    t.mock.timers.tick(4000);
    await h.offer(t);
    t.mock.timers.tick(4400);
    assert.equal(h.stops(), 0, "4.9 s into the question's own window");
    if (leaves) {
      await h.leave();
    }
    t.mock.timers.tick(100);
    assert.equal(h.stops(), 1);
    assert.equal(keys.raw, false);
    assert.equal(await h.code, EXIT.timeout);
    assert.equal(h.err(), `${OFFERED}No file was accepted in time, so nothing was saved.\n`);
    t.mock.timers.reset();
  }
});

test("--wait that runs out before any offer says that nobody submitted", async (t) => {
  const { h } = await askingHarness(t, { waitMs: 5000 });
  t.mock.timers.tick(5000);
  assert.equal(await h.code, EXIT.timeout);
  assert.equal(h.err(), "Nobody submitted a file in time.\n");
});

test("--check asks about the number and then about the file, each with its own window", async (t) => {
  const { h, keys } = await askingHarness(t, { waitMs: 5000, check: true });
  const number = await h.ask(t, NUMBER);
  keys.emit("data", Buffer.from("y"));
  assert.equal(await number.answer, true);
  assert.equal(keys.raw, false, "given back between the two");
  t.mock.timers.tick(4000);
  const first = await h.offer(t);
  t.mock.timers.tick(4400);
  assert.equal(h.stops(), 0);
  await h.leave();
  assert.equal(await first.answer, false);
  h.emit({ type: "waiting" });
  // The pinned sender is back: the receiver asks only about its offer.
  const second = await h.offer(t);
  keys.emit("data", Buffer.from("y"));
  assert.equal(await second.answer, true);
  h.emit({ type: "sender-key", fingerprint: FINGERPRINT });
  save(h);
  assert.equal(await h.code, EXIT.delivered);
  assert.equal(h.err(), ASKED + OFFERED + LEFT + WAITING + OFFERED + SAVED);
});

test("--check whose file question runs out of --wait says that no file was accepted", async (t) => {
  const { h, keys } = await askingHarness(t, { waitMs: 5000, check: true });
  await h.ask(t, NUMBER);
  keys.emit("data", Buffer.from("y"));
  await turn();
  await h.offer(t);
  t.mock.timers.tick(4500);
  assert.equal(await h.code, EXIT.timeout);
  assert.equal(h.err(), `${ASKED}${OFFERED}No file was accepted in time, so nothing was saved.\n`);
});

test("--check -y prints the fingerprint at the accept, since it asked only about the number", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const keys = fakeKeys();
  const h = harness(60_000, true, keys);
  await h.ready();
  await h.ask(t, NUMBER);
  keys.emit("data", Buffer.from("y"));
  await turn();
  h.emit({ type: "sender-key", fingerprint: FINGERPRINT });
  save(h);
  assert.equal(await h.code, EXIT.delivered);
  assert.equal(h.err(), ASKED + KEY_LINES + SAVED);
});

for (const [signal, exit] of [
  ["SIGHUP", 129],
  ["SIGINT", 130],
  ["SIGQUIT", 131],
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
  [{ type: "failed", reason: "too-big" }, EXIT.failed, /more than --max-size,/],
  [{ type: "failed", reason: "too-slow" }, EXIT.failed, /took too long/],
  [
    { type: "declined" },
    EXIT.declined,
    "You declined the file, so nothing was saved. Run fidant request again for a new link.\n",
  ],
  [{ type: "error", problem: "old-server" }, EXIT.error, OLD_SERVER],
  [{ type: "error", problem: "taken" }, EXIT.error, TAKEN],
  [{ type: "error", problem: "bad-key" }, EXIT.error, /The sender's key didn't work\./],
  [
    { type: "error", problem: "differs" },
    EXIT.error,
    "The safety numbers differ, so nothing was saved. Run fidant request again for a new link.\n",
  ],
  [{ type: "error", problem: "lost" }, EXIT.error, /was lost, so no file was saved\.\n$/],
  [{ type: "error", problem: "save" }, EXIT.error, /couldn't be saved, so it was removed\.\n$/],
  [
    { type: "error", problem: "save", cause: FULL },
    EXIT.error,
    "The file couldn't be saved, so it was removed. The reason: no space left on device (ENOSPC). Free some space or name a folder on another disk, and run fidant request again for a new link.\n",
  ],
  [
    { type: "error", problem: "save", cause: DENIED },
    EXIT.error,
    /was removed\. The reason: permission denied \(EACCES\)\.\n$/,
  ],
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

test("a request link that can't be written ends the run at once with exit 1", async () => {
  let err = "";
  const code = await runRequest({
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    folder: "/tmp/in",
    waitMs: 60_000,
    io: {
      out() {},
      link() {
        throw new Error("the link can't be written to stdout");
      },
      err: { write: (text) => (err += text) },
    },
    receive: () => assert.fail("nothing waits on the link"),
  });
  assert.equal(code, EXIT.error);
  assert.equal(err, "Could not start: the link can't be written to stdout\n");
});

test("--max-size reaches the receiver, and a larger file exits 21 with no second stdout line", async () => {
  const h = harness(60_000, true, undefined, undefined, { ...FILE, maxSize: 500 });
  await h.ready();
  assert.equal(h.options()?.maxSize, 500);
  h.finish({ type: "failed", reason: "too-big" });
  assert.equal(await h.code, EXIT.failed);
  assert.equal(h.err(), "The sender offered more than --max-size, so the CLI declined it.\n");
  assert.deepEqual(h.out, [URL_LINE]);
});

test("the relays the pages name and --from reach every receiver, and no output, a group's on the real collector too", async () => {
  for (const answer of [
    { ...FILE, from: "Anna" },
    { ...SAVE_SECRET, from: "Anna" },
    { ...FILE, from: "Anna", group: true },
  ]) {
    const h = harness(60_000, true, undefined, undefined, answer);
    await h.ready();
    assert.equal(h.options()?.from, "Anna");
    assert.deepEqual(h.options()?.relayUrls, ["turn:relay.test:3478"]);
    assert.equal(h.options()?.group, answer.group);
    h.events.emit("SIGINT", "SIGINT");
    assert.equal(await h.code, SIGNAL_EXIT.SIGINT);
    assert.doesNotMatch(h.out.join() + h.err(), /Anna/);
  }
});

/** runRequest with --group on the real collector, with receivers that the test drives. */
async function groupHarness(waitMs = 60_000, answer = FILE) {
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
    relayUrls: undefined,
    ...answer,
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
          onEvent({ type: "offer", files: [{ name, size }], size, from: "" });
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
  await h.run(1).finish({ type: "saved", paths: ["/tmp/in/b.txt"] });
  assert.deepEqual(h.out, [URL_LINE, "/tmp/in/b.txt"], "at once, while another is under way");
  await h.run(0).finish({ type: "saved", paths: ["/tmp/in/a.txt"] });
  h.events.emit("SIGTERM", "SIGTERM");
  assert.equal(await h.code, 143, "a signal wins, with the saved files kept");
  assert.deepEqual(h.out, [URL_LINE, "/tmp/in/b.txt", "/tmp/in/a.txt"]);
  assert.equal(h.events.listenerCount("SIGTERM"), 0);
  assert.deepEqual(h.err().split("\n").slice(2), [
    `Submission 1: Sender's key fingerprint: ${"a".repeat(22)}`,
    "Submission 1: File: a?[2J?.txt",
    "Submission 1: Size: 1.0 kB",
    "Waiting for the sender to allow our relay…",
    "They must have their page open and answer there. fidant submit can't ask them: they have to run it again with --relay. If this run has ended by then, start a new one and send them its link.",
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

test("--group says that a submission came again, with no second path and no count", async () => {
  const h = await groupHarness();
  h.run(0).accept("a.txt");
  await h.run(0).finish({ type: "saved", paths: ["/tmp/in/a.txt"] });
  h.run(1).accept("a.txt");
  await h.run(1).finish({ type: "repeated" });
  h.events.emit("SIGTERM", "SIGTERM");
  assert.equal(await h.code, 143);
  assert.deepEqual(h.out, [URL_LINE, "/tmp/in/a.txt"]);
  assert.match(
    h.err(),
    /\nSubmission 2: The same submission came again from the same sender, who hadn't heard that it arrived\. It was saved already, so this copy wasn't kept\.\nSaved 1 file\.\n$/,
  );
});

test("--group exits 0 when --wait runs out with a file saved, and an accept doesn't stop the timer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await groupHarness(5000);
  h.run(0).accept("a.txt");
  await h.run(0).finish({ type: "saved", paths: ["/tmp/in/a.txt"] });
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
  await full.run(0).finish({ type: "saved", paths: ["/tmp/in/a.txt"] });
  full.run(1).accept("b.txt");
  await full.run(1).finish({ type: "error", problem: "save", cause: FULL });
  assert.equal(await full.code, EXIT.error);
  assert.deepEqual(full.out, [URL_LINE, "/tmp/in/a.txt"]);
  assert.match(
    full.err(),
    /\nSubmission 2: The folder or disk can't take the file.* The reason: no space left on device \(ENOSPC\)\. Free some space .*\nSaved 1 file\.\n$/,
  );
});

test("--group exits 0 and says so once the link is full", async () => {
  const h = await groupHarness();
  for (let at = 0; at < 100; at++) {
    h.run(at).accept("a.txt");
    await h.run(at).finish({ type: "saved", paths: [`/tmp/in/${at}.txt`] });
  }
  assert.equal(await h.code, EXIT.delivered);
  assert.equal(h.out.length, 101);
  assert.match(h.err(), /\nSaved 100 files\.\nThe link is full: .*100 files.*512 MiB.*\n$/);
});

test("--stop-after ends the link at that number, and names it", async () => {
  for (const [stopAfter, answer, full] of [
    [1, {}, "1 file, and 512 MiB in all"],
    [2, {}, "2 files, and 512 MiB in all"],
    [1, { fields: [field("Contract")] }, "1 submission, and 512 MiB in all"],
    [2, { secret: true }, "2 secrets"],
    [2, { fields: [{ ...TEXT }] }, "2 submissions"],
  ] as const) {
    const h = await groupHarness(60_000, { ...FILE, ...answer, stopAfter });
    for (let at = 0; at < stopAfter; at++) {
      h.run(at).accept("a.txt");
      await h.run(at).finish({ type: "saved", paths: [`/tmp/in/${at}.txt`] });
    }
    assert.equal(await h.code, EXIT.delivered);
    assert.equal(h.runs.length, stopAfter, "nothing more parks");
    assert.ok(h.err().endsWith(`\nThe link is full: it takes at most ${full}.\n`), h.err());
  }
});

test("--group with --max-size names it for a submission that is too large, and goes on", async () => {
  const h = await groupHarness(60_000, { ...FILE, maxSize: 500 });
  h.run(0).emit({ type: "paired" });
  h.run(0).emit({ type: "sender-key", fingerprint: "f".repeat(22) });
  await h.run(0).finish({ type: "failed", reason: "too-big" });
  assert.match(
    h.err(),
    /\nSubmission 1: The sender offered more than --max-size, so the CLI declined it\.\n$/,
  );
  assert.equal(h.runs.length, 2);
  h.events.emit("SIGINT", "SIGINT");
  assert.equal(await h.code, 130);
});

/** The receiver takes a secret of 7 bytes that its sender named. */
const secretOffer = {
  type: "offer",
  files: [{ name: "hunter.txt", size: 7 }],
  size: 7,
  from: "Anna",
} satisfies ReceiverEvent;
/** The end of a run that got `secret` to show. */
const shown = (secret: string | Uint8Array): ReceiverEnd => ({
  type: "saved",
  secrets: [typeof secret === "string" ? new TextEncoder().encode(secret) : secret],
});
/** Neither stream may tell the secret's size or the name its sender gave it. */
const untold = (h: { out: string[]; err(): string }) =>
  assert.doesNotMatch(h.out.join("\n") + h.err(), /hunter\.txt|Size|Received|%|\b7\b|kB/);
const ASKS_SECRET = `${KEY_LINES}Offered: an answer from Anna (not verified)\n`;
const CANT_SHOW =
  "Some characters of the secret can't be shown. To save it exactly, run fidant request again with a folder.\n";

test("--secret asks for one text, and a run without it for one file", async () => {
  for (const [answer, fields] of [
    [FILE, REQUEST_FORM],
    [SAVE_SECRET, SECRET_FORM],
    [SHOW_SECRET, SECRET_FORM],
  ] as const) {
    const h = harness(60_000, true, undefined, undefined, answer);
    await h.ready();
    assert.deepEqual(h.options()?.fields, fields);
    assert.equal(h.options()?.folder, answer.folder);
    h.finish({ type: "stopped" });
    await h.code;
  }
});

test("a secret goes to stdout alone, once its checksum matched, without its size or name", async () => {
  for (const [secret, printed, line] of [
    ["two\r\nlines\tof 100%s", "two\nlines\tof 100%s", ""],
    ["", "", ""],
    ["\x1b[2Jhunter2", "?[2Jhunter2", CANT_SHOW],
    [new Uint8Array([0x61, 0xff]), "a\ufffd", CANT_SHOW],
  ] as const) {
    const h = harness(60_000, true, undefined, undefined, SHOW_SECRET);
    await h.ready();
    h.emit({ type: "waiting" });
    h.emit({ type: "sender-key", fingerprint: FINGERPRINT });
    h.emit(secretOffer);
    assert.deepEqual(h.out, [URL_LINE]);
    h.finish(shown(secret));
    assert.equal(await h.code, EXIT.delivered);
    assert.deepEqual(h.out, [URL_LINE, printed]);
    assert.equal(
      h.err(),
      `${WAITING}${KEY_LINES}From Anna (not verified)\nChecksum matched.\n${line}`,
    );
  }
});

test("a saved secret's path goes to stdout, without its size or the sender's name for it", async () => {
  const h = harness(60_000, true, undefined, undefined, SAVE_SECRET);
  await h.ready();
  h.emit({ type: "sender-key", fingerprint: FINGERPRINT });
  h.emit(secretOffer);
  h.finish({ type: "saved", paths: ["/tmp/in/secret.txt"] });
  assert.equal(await h.code, EXIT.delivered);
  assert.deepEqual(h.out, [URL_LINE, "/tmp/in/secret.txt"]);
  assert.equal(
    h.err(),
    `${KEY_LINES}From Anna (not verified)\nChecksum matched.\nSaved /tmp/in/secret.txt\n`,
  );
  untold(h);
});

for (const [answer, verb, done] of [
  [SAVE_SECRET, "save", "saved"],
  [SHOW_SECRET, "show", "shown"],
] as const) {
  const question = `Press y to ${verb} the secret, n to decline it.\n`;

  test(`the question before a secret is ${done} tells no size, and n declines it`, async (t) => {
    const { h, keys } = await askingHarness(t, { answer });
    await h.offer(t);
    keys.emit("data", Buffer.from("n"));
    h.finish({ type: "declined" });
    assert.equal(await h.code, EXIT.declined);
    assert.equal(
      h.err(),
      `${ASKS_SECRET}${question}You declined the secret, so nothing was ${done}. Run fidant request again for a new link.\n`,
    );
    untold(h);
    t.mock.timers.reset();

    const unnamed = await askingHarness(t, { answer });
    await unnamed.h.offer(t, "");
    assert.equal(unnamed.h.err(), `${KEY_LINES}Offered: an answer\n${question}`);
    unnamed.h.finish({ type: "stopped" });
    await unnamed.h.code;
  });

  test(`--wait and a terminal that can't be read say that no secret was ${done}`, async (t) => {
    const asked = await askingHarness(t, { waitMs: 5000, answer });
    await asked.h.offer(t);
    t.mock.timers.tick(5000);
    assert.equal(await asked.h.code, EXIT.timeout);
    assert.equal(
      asked.h.err(),
      `${ASKS_SECRET}${question}No secret was accepted in time, so nothing was ${done}.\n`,
    );
    t.mock.timers.reset();

    const { h } = await askingHarness(t, { waitMs: 5000, answer });
    t.mock.timers.tick(5000);
    await h.code;
    assert.equal(h.err(), "Nobody submitted a secret in time.\n");

    const keys = fakeKeys(() => {
      throw new Error("EIO");
    });
    const unread = harness(60_000, true, keys, { check: false, file: true }, answer);
    await unread.ready();
    await unread.offer(t);
    assert.equal(await unread.code, EXIT.error);
    assert.equal(
      unread.err(),
      `The terminal can't be read, so nobody can accept the secret. Use -y to ${verb} it without asking.\n`,
    );
  });

  test(`no end of a run whose secret would be ${done} speaks of a file it asked for`, async () => {
    for (const end of [
      { type: "failed", reason: "checksum" },
      { type: "failed", reason: "invalid" },
      { type: "failed", reason: "mismatch" },
      { type: "failed", reason: "too-big" },
      { type: "failed", reason: "too-slow" },
      { type: "error", problem: "differs" },
      { type: "error", problem: "lost" },
      { type: "error", problem: "taken" },
      // Only a run that saves can fail to.
      ...(done === "saved"
        ? ([
            { type: "error", problem: "save" },
            { type: "error", problem: "name" },
          ] as const)
        : []),
    ] as const) {
      for (const group of [false, true]) {
        const h = group
          ? await groupHarness(60_000, answer)
          : harness(60_000, true, undefined, undefined, answer);
        if ("run" in h) {
          h.run(0).accept("a");
          await h.run(0).finish(end);
          h.events.emit("SIGINT", "SIGINT");
        } else {
          await h.ready();
          h.finish(end);
        }
        await h.code;
        const label = `${JSON.stringify(end)} ${group}`;
        assert.deepEqual(h.out, [URL_LINE], label);
        const said = h.err();
        assert.doesNotMatch(said, /\bfile\b|32 MiB/, label);
        if (done === "shown") {
          assert.doesNotMatch(said, /was removed|was saved/, label);
        }
      }
    }
  });
}

test("a reply that doesn't fit the form says what the CLI asked for", async () => {
  for (const [answer, words] of [
    [FILE, "it isn't one file."],
    [SAVE_SECRET, "it isn't one secret."],
    [SHOW_SECRET, "it isn't one secret."],
    [MIXED, "it doesn't hold what each field asks for."],
  ] as const) {
    const h = harness(60_000, true, undefined, undefined, answer);
    await h.ready();
    h.finish({ type: "failed", reason: "mismatch" });
    assert.equal(await h.code, EXIT.failed);
    assert.equal(h.err(), `The sender's reply doesn't match this request: ${words}\n`);
  }
});

test("--group shows each secret after its submission's line, and counts them", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await groupHarness(5000, SHOW_SECRET);
  h.run(0).accept("a.txt", 7);
  await settled();
  h.run(1).accept("b.txt", 7);
  await h.run(1).finish(shown("second"));
  await h.run(0).finish(shown("fi\x1brst"));
  t.mock.timers.tick(5000);
  assert.equal(await h.code, EXIT.delivered);
  assert.deepEqual(h.out, [URL_LINE, "second", "fi?rst"]);
  assert.deepEqual(h.err().split("\n").slice(2), [
    `Submission 1: Sender's key fingerprint: ${"a".repeat(22)}`,
    `Submission 2: Sender's key fingerprint: ${"b".repeat(22)}`,
    "Submission 2: Checksum matched.",
    "Submission 1: Checksum matched.",
    `Submission 1: ${CANT_SHOW.trimEnd()}`,
    "Showed 2 secrets.",
    "",
  ]);
});

test("--group says in a secret's words that none came, that one was cut off and that the link is full", async (t) => {
  for (const [answer, done, cut, count] of [
    [SAVE_SECRET, "saved", "it was removed", "Saved 100 secrets."],
    [SHOW_SECRET, "shown", "nothing was shown", "Showed 100 secrets."],
  ] as const) {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const none = await groupHarness(5000, answer);
    none.run(0).accept("a.txt");
    none.events.emit("SIGTERM", "SIGTERM");
    await none.code;
    assert.ok(
      none.err().endsWith(`Submission 1: Stopped before the whole secret arrived, so ${cut}.\n`),
    );
    const late = await groupHarness(5000, answer);
    t.mock.timers.tick(5000);
    assert.equal(await late.code, EXIT.timeout);
    assert.ok(late.err().endsWith(`No secret was ${done} in time.\n`));
    t.mock.timers.reset();

    const full = await groupHarness(60_000, answer);
    for (let at = 0; at < 100; at++) {
      full.run(at).accept("a.txt", 7);
      await full
        .run(at)
        .finish(answer.folder ? { type: "saved", paths: [`/tmp/in/${at}.txt`] } : shown("x"));
    }
    assert.equal(await full.code, EXIT.delivered);
    assert.equal(full.out.length, 101);
    assert.ok(full.err().endsWith(`\n${count}\nThe link is full: it takes at most 100 secrets.\n`));
  }
});

const field = (label: string) => ({ kind: "file", label }) as const;
const CONTRACT_AND_ID: Answer = {
  ...FILE,
  fields: [field(`Signed ${BIDI}contract`), field("ID")],
};

test("with fields, stdout says which file answers which, and stderr has a line for each", async () => {
  const h = harness(60_000, true, undefined, undefined, CONTRACT_AND_ID);
  await h.ready();
  assert.deepEqual(h.options()?.fields, CONTRACT_AND_ID.fields);
  h.emit({ type: "sender-key", fingerprint: FINGERPRINT });
  h.emit({
    type: "offer",
    files: [
      { name: "a\x1b.pdf", size: 900 },
      { name: "b.pdf", size: 100 },
    ],
    size: 1000,
    from: "Anna",
  });
  h.emit({ type: "progress", bytes: 900 });
  h.emit({ type: "progress", bytes: 1000 });
  assert.deepEqual(h.out, [URL_LINE]);
  h.finish({ type: "saved", paths: ["/tmp/in/a_.pdf", "/tmp/in/b.pdf"] });
  assert.equal(await h.code, EXIT.delivered);
  assert.deepEqual(h.out, [
    URL_LINE,
    `Signed ${BIDI}contract\t/tmp/in/a_.pdf`,
    "ID\t/tmp/in/b.pdf",
  ]);
  assert.equal(
    h.err(),
    `${KEY_LINES}File for Signed ?contract: a?.pdf (900 B)
File for ID: b.pdf (100 B)
From Anna (not verified)
Received 900 B of 1.0 kB (90%)
Received 1.0 kB of 1.0 kB (100%)
Checksum matched.
Saved /tmp/in/a_.pdf
Saved /tmp/in/b.pdf
`,
  );
});

test("one field given prints its label too, and speaks of one file", async (t) => {
  const { h, keys } = await askingHarness(t, { answer: { ...FILE, fields: [field("File")] } });
  const { answer } = await h.offer(t);
  assert.equal(h.err(), OFFERED);
  keys.emit("data", Buffer.from("y"));
  assert.equal(await answer, true);
  h.emit({ type: "sender-key", fingerprint: FINGERPRINT });
  save(h);
  assert.equal(await h.code, EXIT.delivered);
  assert.deepEqual(h.out, [URL_LINE, "File\t/tmp/in/a.txt"]);
  assert.equal(
    h.err(),
    `${OFFERED}File for File: a.txt (10 B)\n${SAVED.slice(SAVED.indexOf("From Anna"))}`,
  );
});

test("with several fields, one question covers the files, and a no declines them", async (t) => {
  const { h, keys } = await askingHarness(t, { answer: CONTRACT_AND_ID });
  const { answer } = await h.offer(t);
  const asked = OFFERED.replace(SAVE, "Press y to save the files, n to decline them.\n");
  assert.equal(h.err(), asked);
  keys.emit("data", Buffer.from("n"));
  assert.equal(await answer, false);
  h.finish({ type: "declined" });
  assert.equal(await h.code, EXIT.declined);
  assert.equal(
    h.err(),
    `${asked}You declined the files, so nothing was saved. Run fidant request again for a new link.\n`,
  );
});

test("with several fields, a terminal that can't be read says that nobody can accept the files", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const keys = fakeKeys(() => {
    throw new Error("EIO");
  });
  const h = harness(60_000, true, keys, { check: false, file: true }, CONTRACT_AND_ID);
  await h.ready();
  await h.offer(t);
  assert.equal(await h.code, EXIT.error);
  assert.equal(
    h.err(),
    "The terminal can't be read, so nobody can accept the files. Use -y to save them without asking.\n",
  );
});

for (const [end, words] of [
  [
    { type: "failed", reason: "mismatch" },
    "The sender's reply doesn't match this request: it doesn't hold a file for each field.",
  ],
  [
    { type: "failed", reason: "checksum" },
    "The checksum did not match, so the files were removed.",
  ],
  [
    { type: "failed", reason: "invalid" },
    "The sender sent data that isn't valid, so the files were removed.",
  ],
  [{ type: "error", problem: "save" }, "The files couldn't be saved, so they were removed."],
  [
    { type: "error", problem: "name" },
    "A file couldn't be saved under its name, so none was: the folder doesn't take that name, or has 100 files with it.",
  ],
] as const) {
  test(`with several fields, ${JSON.stringify(end)} speaks of all the files`, async () => {
    const h = harness(60_000, true, undefined, undefined, CONTRACT_AND_ID);
    await h.ready();
    h.finish(end);
    await h.code;
    assert.equal(h.err(), `${words}\n`);
    assert.deepEqual(h.out, [URL_LINE]);
  });
}

test("with several fields, a drop and what continues speak of the files", async () => {
  const h = harness(60_000, true, undefined, undefined, CONTRACT_AND_ID);
  await h.ready();
  h.emit({ type: "dropped" });
  h.emit({ type: "resumed" });
  assert.equal(
    h.err(),
    "The connection to the sender dropped. Trying to continue the files for 2 minutes…\n" +
      "Connected to the sender again. The files continue.\n",
  );
  h.finish({ type: "stopped" });
  await h.code;
});

test("--group with fields prints each submission's files together, and counts files", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await groupHarness(5000, { ...FILE, fields: [field("Contract"), field("ID")] });
  for (const at of [0, 1]) {
    h.run(at).emit({ type: "paired" });
    h.run(at).emit({ type: "sender-key", fingerprint: FINGERPRINT });
    h.run(at).emit({
      type: "offer",
      files: [
        { name: "a.pdf", size: 900 },
        { name: "b.pdf", size: 100 },
      ],
      size: 1000,
      from: "",
    });
    await settled();
  }
  const before = h.err();
  assert.match(
    before,
    /\nSubmission 2: File for Contract: a\.pdf \(900 B\)\nSubmission 2: File for ID: b\.pdf \(100 B\)\n$/,
  );
  // Both end in the same turn.
  void h.run(1).finish({ type: "saved", paths: ["/tmp/in/a (1).pdf", "/tmp/in/b (1).pdf"] });
  void h.run(0).finish({ type: "saved", paths: ["/tmp/in/a.pdf", "/tmp/in/b.pdf"] });
  await settled();
  t.mock.timers.tick(5000);
  assert.equal(await h.code, EXIT.delivered);
  assert.deepEqual(h.out, [
    URL_LINE,
    "Contract\t/tmp/in/a (1).pdf",
    "ID\t/tmp/in/b (1).pdf",
    "Contract\t/tmp/in/a.pdf",
    "ID\t/tmp/in/b.pdf",
  ]);
  assert.equal(
    h.err().slice(before.length),
    `Submission 2: Checksum matched.
Submission 2: Saved /tmp/in/a (1).pdf
Submission 2: Saved /tmp/in/b (1).pdf
Submission 1: Checksum matched.
Submission 1: Saved /tmp/in/a.pdf
Submission 1: Saved /tmp/in/b.pdf
Saved 4 files.
`,
  );
});

test("--group with fields says that the link is full of submissions, not files", async () => {
  const h = await groupHarness(60_000, { ...FILE, fields: [field("Contract"), field("ID")] });
  for (let at = 0; at < 100; at++) {
    h.run(at).accept("a.txt");
    await h.run(at).finish({ type: "saved", paths: ["/tmp/in/a", "/tmp/in/b"] });
  }
  assert.equal(await h.code, EXIT.delivered);
  assert.ok(
    h
      .err()
      .endsWith(
        "\nSaved 200 files.\nThe link is full: it takes at most 100 submissions, and 512 MiB in all.\n",
      ),
  );
});

test("--group with several fields says that a submission's files were removed", async () => {
  const h = await groupHarness(60_000, { ...FILE, fields: [field("Contract"), field("ID")] });
  h.run(0).accept("a.txt");
  await h.run(0).finish({ type: "error", problem: "taken" });
  h.run(1).accept("a.txt");
  h.run(2).accept("a.txt");
  await h.run(1).finish({ type: "error", problem: "save" });
  h.events.emit("SIGTERM", "SIGTERM");
  assert.equal(await h.code, 143);
  assert.match(
    h.err(),
    /\nSubmission 1: Another sender's key arrived, so the files were removed\.\n/,
  );
  assert.match(
    h.err(),
    /\nSubmission 2: The folder or disk can't take the files, so they were removed and the link takes no new submission\.\n/,
  );
  assert.match(
    h.err(),
    /\nSubmission 3: Stopped before all the files arrived, so they were removed\.\n$/,
  );
});

/** What the receiver hands over for a form whose texts are shown. */
const bytes = (...texts: string[]) => texts.map((text) => new TextEncoder().encode(text));

test("a mixed form prints each item under its label in the form's order, saved or shown", async () => {
  for (const [answer, end, lines, saved] of [
    [
      MIXED,
      { type: "saved", paths: ["/tmp/in/IBAN.txt", "/tmp/in/id.pdf", "/tmp/in/Size.txt"] },
      ["IBAN\t/tmp/in/IBAN.txt", "ID\t/tmp/in/id.pdf", "Size\t/tmp/in/Size.txt"],
      "Saved /tmp/in/IBAN.txt\nSaved /tmp/in/id.pdf\nSaved /tmp/in/Size.txt\n",
    ],
    [
      { ...MIXED, showTexts: true },
      { type: "saved", paths: ["/tmp/in/id.pdf"], secrets: bytes("SE1\x1b", "M") },
      ["IBAN:\nSE1?", "ID\t/tmp/in/id.pdf", "Size:\nM"],
      "Some characters of IBAN can't be shown. To save it exactly, run fidant request again with a folder.\nSaved /tmp/in/id.pdf\n",
    ],
  ] as const) {
    const h = harness(60_000, true, undefined, undefined, answer);
    await h.ready();
    assert.equal(h.options()?.showSecret ?? false, "showTexts" in answer);
    h.emit({ type: "sender-key", fingerprint: FINGERPRINT });
    // The receiver tells only the files.
    h.emit({ type: "offer", files: [{ name: "id.pdf", size: 100 }], size: 100, from: "" });
    h.finish(end as unknown as ReceiverEnd);
    assert.equal(await h.code, EXIT.delivered);
    assert.deepEqual(h.out, [URL_LINE, ...lines]);
    assert.equal(h.err(), `${KEY_LINES}File for ID: id.pdf (100 B)\nChecksum matched.\n${saved}`);
  }
});

test("a form without a file, on a terminal, shows its texts and speaks of an answer", async (t) => {
  const answer: Answer = { folder: undefined, showTexts: true, fields: [{ ...TEXT }] };
  const { h, keys } = await askingHarness(t, { answer });
  const asked = await h.offer(t);
  assert.match(h.err(), /\nOffered: an answer from Anna \(not verified\)\n/);
  assert.match(h.err(), /Press y to show the answer, n to decline it\./);
  keys.emit("data", Buffer.from("y"));
  assert.equal(await asked.answer, true);
  h.finish({ type: "saved", secrets: bytes("SE1") });
  assert.equal(await h.code, EXIT.delivered);
  assert.deepEqual(h.out, [URL_LINE, "IBAN:\nSE1"]);
});

test("the question before a mixed form rounds its size up, so it doesn't tell a text's length", async (t) => {
  const { h, keys } = await askingHarness(t, { answer: { ...MIXED, showTexts: true } });
  const { answer } = await h.offer(t);
  assert.match(h.err(), /\nOffered: at most 1\.0 MB from Anna \(not verified\)\n/);
  assert.match(h.err(), /Press y to receive the answer, n to decline it\./);
  keys.emit("data", Buffer.from("n"));
  assert.equal(await answer, false);
  h.finish({ type: "declined" });
  assert.equal(await h.code, EXIT.declined);
});

test("no end of a mixed form's run speaks of a file or a secret", async () => {
  for (const [answer, gone] of [
    [MIXED, /removed|nothing was kept|saved/],
    [{ ...MIXED, showTexts: true }, /nothing was kept|received/],
  ] as const) {
    for (const end of [
      { type: "failed", reason: "checksum" },
      { type: "failed", reason: "invalid" },
      { type: "error", problem: "save" },
      { type: "error", problem: "name" },
    ] as ReceiverEnd[]) {
      const h = harness(60_000, true, undefined, undefined, answer);
      await h.ready();
      h.finish(end);
      await h.code;
      assert.match(h.err(), gone, JSON.stringify(end));
      const said = h.err().replace("has 100 files with it", "");
      assert.doesNotMatch(said, /\bfiles?\b|secret|undefined/, JSON.stringify(end));
      assert.deepEqual(h.out, [URL_LINE]);
    }
  }
});

test("--group with a mixed form keeps each submission's items together, and counts submissions", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await groupHarness(5000, { ...MIXED, showTexts: true });
  for (const at of [0, 1]) {
    h.run(at).accept("id.pdf");
    await settled();
  }
  void h.run(1).finish({ type: "saved", paths: ["/tmp/in/b.pdf"], secrets: bytes("b", "S") });
  void h.run(0).finish({ type: "saved", paths: ["/tmp/in/a.pdf"], secrets: bytes("a", "M") });
  await settled();
  t.mock.timers.tick(5000);
  assert.equal(await h.code, EXIT.delivered);
  assert.deepEqual(h.out, [
    URL_LINE,
    ...["IBAN:\nb", "ID\t/tmp/in/b.pdf", "Size:\nS"],
    ...["IBAN:\na", "ID\t/tmp/in/a.pdf", "Size:\nM"],
  ]);
  assert.ok(h.err().endsWith("\nReceived 2 submissions.\n"));
});
