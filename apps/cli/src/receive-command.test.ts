import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { constants } from "node:os";
import { type TestContext, test } from "node:test";
import { createLink } from "@fidant/transfer/link";
import { EXIT, SIGNAL_EXIT } from "./exit-codes.ts";
import { runReceive } from "./receive-command.ts";
import type { LinkOptions, ReceiverEnd, ReceiverEvent } from "./receiver.ts";

type Options = Parameters<typeof runReceive>[0];
type Keys = NonNullable<Options["prompt"]>["keys"];

/** A right-to-left override, which printable() replaces. */
const BIDI = String.fromCharCode(0x202e);
const { linkId, secret } = createLink("https://fidant.test");

/** A terminal to read keys from. */
function fakeKeys(setRawMode: () => void = () => {}) {
  return Object.assign(new EventEmitter(), { setRawMode, resume() {}, pause() {} });
}

/** One real turn of the event loop: the prompt's setImmediate and a settled answer. */
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** runReceive with a receiver that the test drives; with `keys` it can ask, about the offer too unless `offer` is false. */
function harness({
  waitMs = 60_000,
  keys,
  offer = true,
  showSecret = true,
  maxSize,
}: {
  waitMs?: number;
  keys?: ReturnType<typeof fakeKeys>;
  offer?: boolean;
  showSecret?: boolean;
  maxSize?: number | undefined;
} = {}) {
  const out: string[] = [];
  let err = "";
  const events = new EventEmitter();
  const { promise: done, resolve: finish } = Promise.withResolvers<ReceiverEnd>();
  let given: LinkOptions | undefined;
  let attempt = new AbortController();
  let stops = 0;
  const code = runReceive({
    link: { linkId, secret },
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: ["turn:relay.test:3478"],
    folder: "/tmp/in",
    showSecret,
    waitMs,
    ...(maxSize !== undefined && { maxSize }),
    upgrade: "upgrade it",
    ...(keys && { prompt: { keys: keys as unknown as Keys, offer } }),
    io: {
      out: (line) => out.push(line),
      err: {
        write(text) {
          err += text;
        },
      },
    },
    events: events as unknown as Pick<NodeJS.Process, "on" | "off">,
    receive(options) {
      given = options;
      return {
        done,
        stop() {
          stops += 1;
          attempt.abort();
          finish({ type: "stopped" });
          return done;
        },
      };
    },
  });
  // runReceive makes the receiver before it first waits.
  const options = given as unknown as LinkOptions;
  /** Puts a question to the run until it is on the screen. */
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
    options,
    stops: () => stops,
    emit: (event: ReceiverEvent) => options.onEvent(event),
    finish,
    /** The sender's safety number is on. */
    number: (t: TestContext) => question(t, (signal) => options.confirm?.("482 913", signal)),
    offer: (t: TestContext, from = "Anna") =>
      question(t, (signal) => options.ask?.({ fingerprint: "", size: 300_000, from }, signal)),
    /** The connection drops. */
    async drop() {
      attempt.abort();
      await turn();
    },
  };
}

const CONNECTING = "Connecting to the sender…\n";
const ASKED =
  "Safety number: 482 913\nPress y if the sender sees the same number, n if it differs.\n";
const OFFERED =
  "Offered: at most 300 kB from Anna (not verified)\nPress y to receive it, n to decline it.\n";

test("gives the receiver the link and the folder, and says what comes on stderr and the paths alone on stdout", async (t) => {
  const stdin = t.mock.getter(process, "stdin", () => assert.fail("stdin was touched"));
  const h = harness({ showSecret: false });
  const { link, folder, showSecret, signalingUrl, relayUrls, confirm, ask } = h.options;
  assert.deepEqual(
    { link, folder, showSecret, signalingUrl, relayUrls, confirm, ask },
    {
      link: { linkId, secret },
      folder: "/tmp/in",
      showSecret: false,
      signalingUrl: "wss://fidant.test/signal",
      relayUrls: ["turn:relay.test:3478"],
      confirm: undefined,
      ask: undefined,
    },
  );
  h.emit({ type: "waiting" });
  h.emit({ type: "paired" });
  h.emit({ type: "relay-wait" });
  h.emit({ type: "relay-wait-long" });
  h.emit({ type: "accepted" });
  h.emit({
    type: "offer",
    files: [
      { name: "a\x1b[2J.txt", size: 400 },
      { name: "b.txt", size: 600 },
    ],
    size: 1000,
    from: `Eve${BIDI}`,
  });
  h.emit({ type: "progress", bytes: 500 });
  h.emit({ type: "dropped" });
  h.emit({ type: "waiting" });
  h.emit({ type: "resumed" });
  h.emit({ type: "progress", bytes: 1000 });
  assert.deepEqual(h.out, [], "nothing on stdout before the checksum matched");
  h.finish({ type: "saved", paths: ["/tmp/in/a.txt", "/tmp/in/b.txt"] });
  assert.equal(await h.code, EXIT.delivered);
  assert.deepEqual(h.out, ["/tmp/in/a.txt", "/tmp/in/b.txt"]);
  assert.deepEqual(h.err().split("\n"), [
    "Connecting to the sender…",
    "Waiting for the sender to allow our relay…",
    "The sender's page or CLI must be open, and they must answer there.",
    "No answer yet. Contact the sender and ask them to check their page or CLI.",
    "File: a?[2J.txt",
    "Size: 400 B",
    "File: b.txt",
    "Size: 600 B",
    "From Eve? (not verified)",
    "Received 500 B of 1.0 kB (50%)",
    "The connection to the sender dropped. Trying to continue the transfer for 2 minutes…",
    "Connected to the sender again. The transfer continues.",
    "Received 1.0 kB of 1.0 kB (100%)",
    "Checksum matched.",
    "Saved /tmp/in/a.txt",
    "Saved /tmp/in/b.txt",
    "",
  ]);
  assert.equal(stdin.mock.callCount(), 0);
});

test("--max-size reaches the receiver, and without it there is no limit", async () => {
  for (const maxSize of [500, undefined]) {
    const h = harness({ maxSize });
    assert.equal(h.options.maxSize, maxSize);
    h.finish({ type: "stopped" });
    await h.code;
  }
});

test("a server that can't be reached for 10 s is said, and so is its return", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const lost = "Lost the server. Reconnecting…\n";
  const back = "Reconnected to the server.\n";
  for (const gone of ["server-connecting", "server-lost"] as const) {
    const h = harness();
    h.emit({ type: gone });
    t.mock.timers.tick(9999);
    h.emit({ type: "server-back" });
    h.emit({ type: gone });
    t.mock.timers.tick(5000);
    // Each new try leaves the 10 s running.
    h.emit({ type: "server-connecting" });
    t.mock.timers.tick(4999);
    assert.equal(h.err(), CONNECTING);
    t.mock.timers.tick(1);
    assert.equal(h.err(), `${CONNECTING}${lost}`);
    h.emit({ type: "server-back" });
    assert.equal(h.err(), `${CONNECTING}${lost}${back}`);
    h.emit({ type: gone });
    h.emit({ type: "server-done" });
    t.mock.timers.tick(10_000);
    assert.equal(h.err(), `${CONNECTING}${lost}${back}`, "the run needs no server");
    h.finish({ type: "stopped" });
    await h.code;
  }
});

test("a shown secret goes to stdout alone, after the files that came with it", async () => {
  const bytes = new TextEncoder().encode("hunter2");
  for (const paths of [[], ["/tmp/in/a.txt"]]) {
    const h = harness();
    assert.equal(h.options.showSecret, true);
    h.emit({ type: "accepted" });
    h.emit({ type: "offer", files: [], size: 0, from: "" });
    h.finish({ type: "saved", secrets: [bytes], ...(paths.length > 0 && { paths }) });
    assert.equal(await h.code, EXIT.delivered);
    assert.deepEqual(h.out, [...paths, "hunter2"]);
    assert.equal(
      h.err(),
      `${CONNECTING}Checksum matched.\n${paths.map((path) => `Saved ${path}\n`).join("")}`,
    );
  }
});

test("several shown secrets each go under their number, and only one that can't be shown is named", async () => {
  const h = harness();
  const encoder = new TextEncoder();
  h.finish({ type: "saved", secrets: [encoder.encode("hunter2"), encoder.encode("a\x1bb")] });
  assert.equal(await h.code, EXIT.delivered);
  assert.deepEqual(h.out, ["Secret 1:\nhunter2", "Secret 2:\na?b"]);
  assert.match(h.err(), /Some characters of Secret 2 can't be shown\./);
  assert.doesNotMatch(h.err(), /Secret 1|hunter2/);
});

test("a secret that can't be shown exactly names the way to save it, which takes a new link", async () => {
  const h = harness();
  h.finish({ type: "saved", secrets: [new TextEncoder().encode("a\x1bb")] });
  assert.equal(await h.code, EXIT.delivered);
  assert.deepEqual(h.out, ["a?b"]);
  assert.match(
    h.err(),
    /To save it exactly, ask the sender for a new link and run fidant receive with a folder\.\n$/,
  );
});

test("--wait ends at the accept, and before any question says that the transfer didn't start", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const late = harness({ waitMs: 5000 });
  t.mock.timers.tick(5000);
  assert.equal(await late.code, EXIT.timeout);
  assert.equal(
    late.err(),
    `${CONNECTING}The transfer didn't start in time, so nothing was received.\n`,
  );
  const h = harness({ waitMs: 5000 });
  h.emit({ type: "accepted" });
  t.mock.timers.tick(10_000);
  assert.equal(h.stops(), 0);
  h.finish({ type: "saved", paths: ["/tmp/in/a.txt"] });
  assert.equal(await h.code, EXIT.delivered);
});

test("--wait that runs out just after n at the number says that the numbers differ, and exits 1", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const keys = fakeKeys();
  const h = harness({ waitMs: 5000, keys });
  const { answer } = await h.number(t);
  keys.emit("data", Buffer.from("n"));
  assert.equal(await answer, false);
  t.mock.timers.tick(5000);
  assert.equal(await h.code, EXIT.error);
  assert.match(h.err(), /said that the safety numbers differ/);
  assert.doesNotMatch(h.err(), /in time/);
});

test("asks about the number and then the offer, each with a full --wait", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const keys = fakeKeys();
  const h = harness({ waitMs: 5000, keys });
  t.mock.timers.tick(4000);
  const number = await h.number(t);
  t.mock.timers.tick(4000);
  keys.emit("data", Buffer.from("y"));
  assert.equal(await number.answer, true);
  const offer = await h.offer(t);
  t.mock.timers.tick(4000);
  assert.equal(h.stops(), 0);
  assert.equal(h.err(), CONNECTING + ASKED + OFFERED);
  keys.emit("data", Buffer.from("y"));
  assert.equal(await offer.answer, true);
  h.emit({ type: "accepted" });
  t.mock.timers.tick(10_000);
  assert.equal(h.stops(), 0);
  h.finish({ type: "stopped" });
  await h.code;
});

test("--wait that runs out at a question says which, and after a match that nothing started", async (t) => {
  for (const [ask, words] of [
    ["number", `${ASKED}No safety number was confirmed in time, so nothing was received.\n`],
    ["offer", `${OFFERED}The offer wasn't accepted in time, so nothing was received.\n`],
    ["match", `${ASKED}The transfer didn't start in time, so nothing was received.\n`],
  ] as const) {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const keys = fakeKeys();
    const h = harness({ waitMs: 5000, keys });
    const { answer } = await (ask === "offer" ? h.offer(t) : h.number(t));
    if (ask === "match") {
      keys.emit("data", Buffer.from("y"));
      assert.equal(await answer, true);
      await turn();
    }
    t.mock.timers.tick(5000);
    assert.equal(await h.code, EXIT.timeout, ask);
    assert.equal(h.err(), CONNECTING + words, ask);
    t.mock.timers.reset();
  }
});

test("-y asks only about the number, and the offer's from is made printable or left out", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const yes = harness({ keys: fakeKeys(), offer: false });
  assert.ok(yes.options.confirm);
  assert.equal(yes.options.ask, undefined);
  yes.finish({ type: "stopped" });
  await yes.code;
  for (const [from, line] of [
    [`Eve\x1b[2J\n${BIDI}`, "Offered: at most 300 kB from Eve?[2J?? (not verified)\n"],
    ["", "Offered: at most 300 kB\n"],
  ] as const) {
    const h = harness({ keys: fakeKeys() });
    await h.offer(t, from);
    assert.ok(h.err().startsWith(CONNECTING + line));
    h.finish({ type: "stopped" });
    await h.code;
  }
});

test("a drop before the answer is said, and the next offer is asked about", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const keys = fakeKeys();
  const h = harness({ keys });
  h.emit({ type: "waiting" });
  const { answer } = await h.offer(t);
  await h.drop();
  assert.equal(await answer, false);
  h.emit({ type: "waiting" });
  h.emit({ type: "waiting" });
  const next = await h.offer(t);
  assert.equal(
    h.err(),
    `${CONNECTING}${OFFERED}The connection to the sender dropped before you answered. Connecting again…\n${OFFERED}`,
  );
  keys.emit("data", Buffer.from("n"));
  assert.equal(await next.answer, false);
  assert.equal(h.stops(), 0, "the receiver sends DECLINE and ends the run itself");
  h.finish({ type: "declined" });
  assert.equal(await h.code, EXIT.declined);
  assert.ok(h.err().endsWith("You declined the offer, so nothing was received.\n"));
});

test("Ctrl-C at a question exits 130, and a terminal that can't be read exits 1 and names -y", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const keys = fakeKeys();
  const h = harness({ keys });
  await h.offer(t);
  keys.emit("data", Buffer.from("\x03"));
  assert.equal(await h.code, SIGNAL_EXIT.SIGINT);
  assert.equal(h.err(), CONNECTING + OFFERED);
  const broken = harness({
    keys: fakeKeys(() => {
      throw new Error("EIO");
    }),
  });
  await broken.offer(t);
  assert.equal(await broken.code, EXIT.error);
  assert.equal(
    broken.err(),
    `${CONNECTING}The terminal can't be read, so nobody can accept the offer. Use -y to receive it without asking.\n`,
  );
});

test("a signal stops the receiver and exits 128 plus its number", async () => {
  for (const [signal, exit] of Object.entries(SIGNAL_EXIT)) {
    const h = harness();
    h.emit({ type: "accepted" });
    h.events.emit(signal, signal);
    assert.equal(await h.code, exit);
    assert.equal(h.stops(), 1);
    assert.equal(h.events.listenerCount(signal), 0);
    assert.deepEqual(h.out, []);
  }
});

test("each end has its own words and exit code, speaks of no request, and holds no part of the link", async () => {
  const said = new Set<string>();
  for (const [end, exit, words] of [
    [
      { type: "failed", reason: "checksum" },
      EXIT.failed,
      /checksum did not match, so nothing was kept\. To start over, run fidant receive again with the same link, or ask the sender for a new one if it no longer works\.$/,
    ],
    [
      { type: "failed", reason: "invalid" },
      EXIT.failed,
      /data that isn't valid, so nothing was kept\. To start over, run fidant receive again with the same link, or ask the sender for a new one if it no longer works\.$/,
    ],
    [{ type: "failed", reason: "outdated" }, EXIT.failed, /^This CLI is older .*; upgrade it\.$/],
    [{ type: "failed", reason: "peer-outdated" }, EXIT.failed, /older than this CLI/],
    [
      { type: "failed", reason: "too-big" },
      EXIT.failed,
      /^The sender offered more than --max-size, so the CLI declined it\.$/,
    ],
    [{ type: "declined" }, EXIT.declined, /^You declined/],
    [
      { type: "error", problem: "unknown" },
      EXIT.error,
      /isn't active: it has ended, or .*Ask the sender to check that the link is still there .*then run fidant receive again\. .*ask for a new one\.$/,
    ],
    [
      { type: "error", problem: "unreadable" },
      EXIT.error,
      /^This link doesn't work: part of it may be missing or wrong\. Copy the whole link again, or ask the sender to send it again\.$/,
    ],
    [{ type: "error", problem: "used" }, EXIT.error, /already been used/],
    [{ type: "error", problem: "busy" }, EXIT.error, /is busy/],
    [
      { type: "error", problem: "connect" },
      EXIT.error,
      /^Couldn't connect to the sender.* go back to Fidant/,
    ],
    [
      { type: "error", problem: "left" },
      EXIT.error,
      /no longer connected\. Ask the sender to check that the link is still there .*then run fidant receive again\. .*ask for a new one\.$/,
    ],
    [
      { type: "error", problem: "lost" },
      EXIT.error,
      /was lost, so nothing was kept\. Ask the sender to check that the link is still there .*then run fidant receive again\. .*ask for a new one\.$/,
    ],
    [
      { type: "error", problem: "unconfirmed" },
      EXIT.error,
      /^The connection ended before both of you had confirmed the safety number, so nothing was received\. .*within 5 minutes.* run fidant receive again with the same link/,
    ],
    // Either side can have said it.
    [
      { type: "error", problem: "differs" },
      EXIT.error,
      /^You or the sender said.* run fidant receive again with the same link/,
    ],
    [
      { type: "error", problem: "check" },
      EXIT.error,
      /no terminal .* paste the link at the prompt/,
    ],
    [{ type: "error", problem: "server" }, EXIT.error, /^The server didn't connect you/],
    [{ type: "error", problem: "save" }, EXIT.error, /couldn't be saved, so all/],
    [{ type: "error", problem: "name" }, EXIT.error, /under its name/],
  ] as const) {
    const label = JSON.stringify(end);
    const h = harness();
    h.finish(end);
    assert.equal(await h.code, exit, label);
    assert.deepEqual(h.out, [], label);
    const line = h.err().slice(CONNECTING.length).trimEnd();
    assert.match(line, words, label);
    assert.doesNotMatch(line, /request|undefined/, label);
    assert.ok(!h.err().includes(secret) && !h.err().includes(linkId), label);
    said.add(line);
  }
  assert.equal(said.size, 19);
});

test("a full disk is named, with what to do", async () => {
  const h = harness();
  h.finish({
    type: "error",
    problem: "save",
    cause: Object.assign(new Error("ENOSPC, write '/tmp/in/a.txt'"), {
      code: "ENOSPC",
      errno: -constants.errno.ENOSPC,
    }),
  });
  assert.equal(await h.code, EXIT.error);
  assert.equal(
    h.err(),
    `${CONNECTING}What the sender sent couldn't be saved, so all of it was removed. The reason: no space left on device (ENOSPC). Free some space or name a folder on another disk, and run fidant receive again with the same link.\n`,
  );
});
