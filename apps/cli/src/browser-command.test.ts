import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, mock, test } from "node:test";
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

/** Runs the command's --browser side with a fake handoff start, and collects what it prints. */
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

/** A handoff that ends at once as given, after the file started to go out or before. */
function endingWith(end: HandoffEnd, failure?: HandoffFailure, fileStarted = false) {
  return async (options: HandoffOptions): Promise<Handoff> => ({
    port: 1234,
    token: "t".repeat(43),
    done: Promise.resolve(end),
    failure,
    fileStarted,
    close: () => options.file.close(),
  });
}

/** A handoff that no page ever takes within --wait, after the file started to go out or before. */
function neverEnding(fileStarted: boolean, onClose = () => {}) {
  return async (options: HandoffOptions): Promise<Handoff> => ({
    port: 1234,
    token: "t".repeat(43),
    // No page ever takes the file.
    done: new Promise<HandoffEnd>(() => {}),
    failure: undefined,
    fileStarted,
    close: async () => {
      onClose();
      await options.file.close();
    },
  });
}

const LATE =
  "fidant: no browser took the file in time; stopped. Run the command again, or, in Safari, which can't take it, run fidant without --browser to send it from here.";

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
    "fidant: could not listen on 127.0.0.1: EADDRINUSE; stopped. Run the command again.",
  ]);
  assert.deepEqual(result.out, []);
  assert.ok(file);
  // A closed handle refuses to read.
  await assert.rejects(file.read(Buffer.alloc(1), 0, 1, 0));
});

test("a read error while handing the file over says so and stops", async () => {
  const start = endingWith("failed", { during: "read", reason: "EIO" });
  const result = await run(start);
  assert.equal(result.code, 1);
  assert.deepEqual(result.err, [
    `fidant: could not read ${path} while handing it over: EIO; stopped. Run the command again.`,
  ]);
});

test("a server error after listening says so and stops", async () => {
  const start = endingWith("failed", { during: "server", reason: "ECONNRESET" });
  const result = await run(start);
  assert.equal(result.code, 1);
  assert.deepEqual(result.err, [
    "fidant: the handoff's server on 127.0.0.1 failed: ECONNRESET; stopped. Run the command again.",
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

test("a handed file exits 0", async () => {
  const start = endingWith("handed");
  const result = await run(start);
  assert.equal(result.code, 0);
  assert.deepEqual(result.err, []);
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

test("a page that moved on to another file stops the command at once", async () => {
  // An odd wait, so its timer is told from any other.
  const waitMs = 4_321_000;
  const setTimer = mock.method(globalThis, "setTimeout");
  const clearTimer = mock.method(globalThis, "clearTimeout");
  try {
    const result = await run(endingWith("dropped"), path, waitMs);
    assert.equal(result.code, 1);
    assert.deepEqual(result.err, ["fidant: the send page moved on without the file; stopped."]);
    const wait = setTimer.mock.calls.filter((call) => call.arguments[1] === waitMs);
    assert.equal(wait.length, 1);
    // The --wait timer is cleared, so it neither fires nor keeps the command running.
    assert.ok(clearTimer.mock.calls.some((call) => call.arguments[0] === wait[0]?.result));
  } finally {
    setTimer.mock.restore();
    clearTimer.mock.restore();
  }
});

test("each way a handoff stops says its own line and exits 1", async () => {
  const lines: [HandoffEnd, string][] = [
    [
      "changed",
      "fidant: the file changed while it was being handed over; stopped. Run the command again once it has stopped changing.",
    ],
    [
      "refused",
      "fidant: too many wrong or missing tokens; stopped. Run the command again for a new address.",
    ],
    [
      "reused",
      "fidant: the address was used twice, so someone else may have read it and taken the file; stopped.",
    ],
  ];
  for (const [end, line] of lines) {
    const result = await run(endingWith(end));
    assert.equal(result.code, 1, end);
    assert.deepEqual(result.err, [line], end);
  }
});

test("no page taking the file within --wait exits 124 and closes the handoff", async () => {
  let closed = 0;
  const result = await run(
    neverEnding(false, () => closed++),
    path,
    20,
  );
  assert.equal(result.code, 124);
  assert.deepEqual(result.err, [LATE]);
  assert.equal(closed, 1);
});

test("a handoff that ends after the file started to go out warns of a theft", async () => {
  // Someone else on this computer may have traded the token, read part of the file and then
  // ended the handoff (decision 0073).
  const lines: [HandoffEnd, string][] = [
    [
      "dropped",
      "fidant: the send page moved on without the file; stopped. The file had started to go out, so if you didn't choose something else on the page, someone else on this computer may have taken part of it.",
    ],
    [
      "refused",
      "fidant: too many wrong or missing tokens; stopped. The file had started to go out, so someone else on this computer may have taken part of it. Run the command again for a new address.",
    ],
  ];
  for (const [end, line] of lines) {
    const result = await run(endingWith(end, undefined, true));
    assert.equal(result.code, 1, end);
    assert.deepEqual(result.err, [line], end);
  }
});

test("no page taking the file within --wait after it started to go out warns of a theft", async () => {
  const result = await run(neverEnding(true), path, 20);
  assert.equal(result.code, 124);
  assert.deepEqual(result.err, [
    "fidant: no browser took the file in time; stopped. The file had started to go out, so if your page didn't show it, someone else on this computer may have taken part of it. Run the command again, or, in Safari, which can't take it, run fidant without --browser to send it from here.",
  ]);
});

test("the other ends say the same after the file started to go out", async () => {
  const lines: [HandoffEnd, HandoffFailure | undefined, string][] = [
    [
      "changed",
      undefined,
      "fidant: the file changed while it was being handed over; stopped. Run the command again once it has stopped changing.",
    ],
    [
      "reused",
      undefined,
      "fidant: the address was used twice, so someone else may have read it and taken the file; stopped.",
    ],
    [
      "failed",
      { during: "read", reason: "EIO" },
      `fidant: could not read ${path} while handing it over: EIO; stopped. Run the command again.`,
    ],
  ];
  for (const [end, failure, line] of lines) {
    const result = await run(endingWith(end, failure, true));
    assert.equal(result.code, 1, end);
    assert.deepEqual(result.err, [line], end);
  }
  const handed = await run(endingWith("handed", undefined, true));
  assert.equal(handed.code, 0);
  assert.deepEqual(handed.err, []);
  assert.deepEqual(handed.out.slice(1), [
    "Handed the file to the page that asked for it. If your browser doesn't show it, someone else on this computer may have taken it.",
  ]);
});
