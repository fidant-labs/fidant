import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { runBrowser } from "./browser-command.ts";
import { REFUSALS } from "./file-problem.ts";
import type { Handoff, HandoffEnd, HandoffFailure, HandoffOptions } from "./handoff.ts";

const ORIGIN = "https://fidant.test";
let dir = "";
let path = "";

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "fidant-browser-"));
  path = join(dir, "notes.txt");
  await writeFile(path, "hello\n");
});

after(() => rm(dir, { recursive: true, force: true }));

/** Runs fidant browser's side with a fake handoff start, and collects what it prints. */
async function run(
  start: (options: HandoffOptions) => Promise<Handoff>,
  filePath = path,
  waitMs = 5000,
) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runBrowser({
    path: filePath,
    origin: ORIGIN,
    waitMs,
    open: false,
    start,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  });
  return { code, out, err };
}

/**
 * A handoff that ends at once as given, after the page took the file unless `taken` is false. The
 * file started to go out exactly when the page took it: both are the hold opening (decision 0085).
 */
function endingWith(end: HandoffEnd, failure?: HandoffFailure, taken = true) {
  return async (options: HandoffOptions): Promise<Handoff> => ({
    port: 1234,
    token: "t".repeat(43),
    taken: taken ? Promise.resolve() : new Promise<void>(() => {}),
    done: Promise.resolve(end),
    failure,
    fileStarted: taken,
    close: () => options.file.close(),
  });
}

/** A handoff that no page ever takes, so the file never starts to go out. */
function neverEnding(onClose = () => {}) {
  return async (options: HandoffOptions): Promise<Handoff> => ({
    port: 1234,
    token: "t".repeat(43),
    // No page ever takes the file.
    taken: new Promise<void>(() => {}),
    done: new Promise<HandoffEnd>(() => {}),
    failure: undefined,
    fileStarted: false,
    close: async () => {
      onClose();
      await options.file.close();
    },
  });
}

const WARNING =
  " The file had started to go out, so someone else on this computer may have taken part of it.";

const LATE =
  "fidant: no browser took the file in time; stopped. Run the CLI again, or, in Safari, which can't take it, run fidant send <file> to send it from here.";

test("a port it can't listen on is said in one line and closes the file", async () => {
  let file: HandoffOptions["file"] | undefined;
  const result = await run(async (options) => {
    file = options.file;
    throw Object.assign(new Error("listen EADDRINUSE: address already in use 127.0.0.1"), {
      code: "EADDRINUSE",
    });
  });
  assert.equal(result.code, 1);
  assert.deepEqual(result.err, [
    "fidant: could not listen on 127.0.0.1: EADDRINUSE; stopped. Run the CLI again.",
  ]);
  assert.deepEqual(result.out, []);
  assert.ok(file);
  // A closed handle refuses to read.
  await assert.rejects(file.read(Buffer.alloc(1), 0, 1, 0));
});

test("a read error while handing the file over says so and stops", async () => {
  const start = endingWith("failed", { during: "read", reason: "EIO" }, false);
  const result = await run(start);
  assert.equal(result.code, 1);
  assert.deepEqual(result.err, [
    `fidant: could not read ${path} while handing it over: EIO; stopped. Run the CLI again.`,
  ]);
});

test("a server error after listening says so and stops", async () => {
  const start = endingWith("failed", { during: "server", reason: "ECONNRESET" }, false);
  const result = await run(start);
  assert.equal(result.code, 1);
  assert.deepEqual(result.err, [
    "fidant: the handoff's server on 127.0.0.1 failed: ECONNRESET; stopped. Run the CLI again.",
  ]);
});

test("an unreadable file is refused before anything listens", {
  skip: process.getuid?.() === 0 ? "root reads every file" : false,
}, async () => {
  const unreadable = join(dir, "secret.txt");
  await writeFile(unreadable, "no peeking\n");
  await chmod(unreadable, 0o000);
  let started = false;
  const result = await run(async () => {
    started = true;
    throw new Error("must not start");
  }, unreadable);
  assert.equal(result.code, 1);
  assert.equal(started, false);
  assert.deepEqual(result.err, [`fidant: cannot read ${unreadable}: permission denied (EACCES)`]);
});

const HANDED =
  "Handed the file to the page that asked for it. If your browser doesn't show it, someone else on this computer may have taken it.";
const LET_GO = "The send page let go of the file; stopped.";

test("a page that took the file and let go of it exits 0", async () => {
  const start = endingWith("handed");
  const result = await run(start);
  assert.equal(result.code, 0);
  assert.deepEqual(result.err, []);
  assert.deepEqual(result.out.slice(-2), [HANDED, LET_GO]);
});

test("says it handed the file as soon as the page takes it, not when the page lets go", {
  timeout: 5000,
}, async () => {
  let take = () => {};
  let letGo = () => {};
  const taken = new Promise<void>((resolve) => {
    take = resolve;
  });
  const done = new Promise<HandoffEnd>((resolve) => {
    letGo = () => resolve("handed");
  });
  const out: string[] = [];
  const running = runBrowser({
    path,
    origin: ORIGIN,
    waitMs: 5000,
    open: false,
    start: async (options) => ({
      port: 1234,
      token: "t".repeat(43),
      taken,
      done,
      failure: undefined,
      fileStarted: true,
      close: () => options.file.close(),
    }),
    out: (line) => out.push(line),
    err: () => {},
  });
  // Let the CLI start and print the address, however slow the machine is.
  while (out.length === 0) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(!out.includes(HANDED));
  take();
  while (out.at(-1) !== HANDED) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  // Taken, still running: the page holds the file.
  assert.ok(!out.includes(LET_GO));
  letGo();
  assert.equal(await running, 0);
  assert.deepEqual(out.slice(-2), [HANDED, LET_GO]);
});

test("the browser's opener learns that a page took the file when the hold opens, not before or later", {
  timeout: 5000,
}, async () => {
  const hold = Promise.withResolvers<void>();
  const done = Promise.withResolvers<HandoffEnd>();
  const opened = Promise.withResolvers<{ url: string; taken: Promise<unknown> }>();
  const running = runBrowser({
    path,
    origin: ORIGIN,
    waitMs: 5000,
    open: true,
    start: async (options) => ({
      port: 1234,
      token: "t".repeat(43),
      taken: hold.promise,
      done: done.promise,
      failure: undefined,
      fileStarted: true,
      close: () => options.file.close(),
    }),
    openUrl: (url, taken) => opened.resolve({ url, taken }),
    out: () => {},
    err: () => {},
  });
  const { url, taken } = await opened.promise;
  assert.equal(url, `${ORIGIN}/send/file#local=1234.${"t".repeat(43)}`);
  let told = false;
  void taken.then(() => {
    told = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(told, false);
  hold.resolve();
  await taken;
  done.resolve("handed");
  assert.equal(await running, 0);
});

test("a drop after the page took the file says both lines, warns and exits 1", async () => {
  const result = await run(endingWith("dropped"));
  assert.equal(result.code, 1);
  assert.deepEqual(result.out.slice(-1), [HANDED]);
  assert.deepEqual(result.err, [
    "fidant: the send page moved on without the file; stopped. The file had started to go out, so if you didn't choose something else on the page, someone else on this computer may have taken part of it.",
  ]);
});

test("a name the send page would refuse is refused before anything listens", async () => {
  // Three spaces in a row and a right-to-left override, which the page refuses (fileProblem).
  for (const name of ["a   b.txt", "invoice‮fdp.exe"]) {
    const refused = join(dir, name);
    await writeFile(refused, "hello\n");
    let started = false;
    const result = await run(async () => {
      started = true;
      throw new Error("must not start");
    }, refused);
    assert.equal(result.code, 1, name);
    assert.equal(started, false, name);
    assert.deepEqual(result.out, [], name);
    assert.deepEqual(result.err, [`fidant: ${REFUSALS.unsafe}`], name);
  }
});

test("a page that moved on to another file stops the CLI at once", async () => {
  const timers = () => process.getActiveResourcesInfo().filter((r) => r === "Timeout").length;
  const running = timers();
  // A --wait past the test, so a timer left behind is still counted below, yet short enough
  // that one left behind doesn't hold the test run open for long.
  const result = await run(endingWith("dropped", undefined, false), path, 10_000);
  assert.equal(result.code, 1);
  assert.deepEqual(result.err, ["fidant: the send page moved on without the file; stopped."]);
  // Dropped before the hold opened: the CLI never says it handed the file.
  assert.ok(!result.out.includes(HANDED));
  // Nothing keeps the CLI running: the --wait timer is gone.
  assert.equal(timers(), running);
});

test("each way a handoff stops says its own line and exits 1", async () => {
  const lines: [HandoffEnd, string][] = [
    [
      "changed",
      "fidant: the file changed while it was being handed over; stopped. Run the CLI again once it has stopped changing.",
    ],
    [
      "refused",
      "fidant: too many wrong or missing tokens; stopped. Run the CLI again for a new address.",
    ],
    [
      "reused",
      "fidant: the address was used twice, so someone else may have read it and taken the file; stopped.",
    ],
  ];
  for (const [end, line] of lines) {
    // Before the page took the file, so nothing had started to go out (decision 0078).
    const result = await run(endingWith(end, undefined, false));
    assert.equal(result.code, 1, end);
    assert.deepEqual(result.err, [line], end);
  }
});

test("no page taking the file within --wait exits 124 and closes the handoff", async () => {
  let closed = 0;
  const result = await run(
    neverEnding(() => closed++),
    path,
    20,
  );
  assert.equal(result.code, 124);
  assert.deepEqual(result.err, [LATE]);
  assert.equal(closed, 1);
  assert.ok(!result.out.includes(HANDED));
});

test("--wait stops counting once the page took the file", async () => {
  const result = await run(
    async (options) => ({
      port: 1234,
      token: "t".repeat(43),
      taken: Promise.resolve(),
      // The page holds the file well past --wait, then lets go of it.
      done: new Promise<HandoffEnd>((resolve) => setTimeout(() => resolve("handed"), 100)),
      failure: undefined,
      fileStarted: true,
      close: () => options.file.close(),
    }),
    path,
    20,
  );
  assert.equal(result.code, 0);
  assert.deepEqual(result.err, []);
  assert.deepEqual(result.out.slice(-2), [HANDED, LET_GO]);
});

test("a handoff that ends after the file started to go out warns of a theft", async () => {
  // Someone else on this computer may have traded the token, opened the hold, read some ranges
  // and then ended the handoff (decisions 0078 and 0085).
  const lines: [HandoffEnd, string][] = [
    [
      "dropped",
      "fidant: the send page moved on without the file; stopped. The file had started to go out, so if you didn't choose something else on the page, someone else on this computer may have taken part of it.",
    ],
    [
      "refused",
      "fidant: too many wrong or missing tokens; stopped. The file had started to go out, so someone else on this computer may have taken part of it. Run the CLI again for a new address.",
    ],
  ];
  for (const [end, line] of lines) {
    const result = await run(endingWith(end, undefined, true));
    assert.equal(result.code, 1, end);
    assert.deepEqual(result.err, [line], end);
  }
});

test("a change or failure after the file started to go out warns of a theft too", async () => {
  // A thief who reads the ranges slowly while the person's file is still being written is still
  // reading when the change ends the handoff as changed, so the line warns (decision 0095).
  const lines: [HandoffEnd, HandoffFailure | undefined, string][] = [
    [
      "changed",
      undefined,
      "fidant: the file changed while it was being handed over; stopped.WARN Run the CLI again once it has stopped changing.",
    ],
    [
      "failed",
      { during: "read", reason: "EIO" },
      `fidant: could not read ${path} while handing it over: EIO; stopped.WARN Run the CLI again.`,
    ],
    [
      "failed",
      { during: "server", reason: "ECONNRESET" },
      "fidant: the handoff's server on 127.0.0.1 failed: ECONNRESET; stopped.WARN Run the CLI again.",
    ],
  ];
  for (const [end, failure, line] of lines) {
    const result = await run(endingWith(end, failure, true));
    assert.equal(result.code, 1, end);
    assert.deepEqual(result.err, [line.replace("WARN", WARNING)], end);
  }
});

test("the address used twice says the same after the file started to go out", async () => {
  const reused = await run(endingWith("reused", undefined, true));
  assert.equal(reused.code, 1);
  assert.deepEqual(reused.err, [
    "fidant: the address was used twice, so someone else may have read it and taken the file; stopped.",
  ]);
  // Whoever opened the hold and let go of it gets the handed line, which warns already, and
  // --wait stopped counting when the hold opened, so no late line follows a started file.
  const handed = await run(endingWith("handed", undefined, true));
  assert.equal(handed.code, 0);
  assert.deepEqual(handed.err, []);
  assert.deepEqual(handed.out.slice(1), [HANDED, LET_GO]);
});
