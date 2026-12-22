import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  driveTerminal,
  maskError,
  readStderr,
  scriptArgv,
  shellQuote,
  startTerminal,
  unkeyed,
  withoutKey,
} from "./terminal.ts";

// A program that reports whether it has a terminal, puts it in raw mode and echoes each key it
// reads as JSON, exiting with 5 on `x`.
const program = `
process.stdout.write("pid " + process.pid + " tty " + (process.stdin.isTTY && process.stdout.isTTY) + "\\n");
process.stdin.setRawMode(true);
process.stdout.write("raw\\n");
process.stdin.on("data", (data) => {
  const keys = data.toString();
  process.stdout.write("got " + JSON.stringify(keys) + "\\n");
  if (keys.includes("x")) process.exit(5);
});
`;

// The runners are often loaded, so these guard against a hang without making a slow run fail.
const guard = 60_000;

/** Whether the process `pid`, or with a negative `pid` every process of its group, ends. */
const gone = async (pid: number) => {
  const until = Date.now() + guard;
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    if (Date.now() > until) {
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

test("gives the program a terminal, passes raw keys and its exit code", async () => {
  const terminal = startTerminal(process.execPath, ["-e", program]);
  try {
    assert.equal((await terminal.waitFor(/pid \d+ tty (\w+)/, guard))[1], "true");
    await terminal.waitFor(/^raw$/m, guard);
    await terminal.press("\x1b[B");
    await terminal.waitFor(/got "\\u001b\[B"/, guard);
    await terminal.press("x");
    const ended = await terminal.exited;
    assert.equal(ended.code, 5);
    assert.match(ended.transcript, /got "x"/);
    assert.equal(await gone(-(terminal.child.pid ?? 0)), true, "script and its cat have ended");
  } finally {
    await terminal.kill();
  }
});

test("keeps the program's stderr out of the terminal and gives it apart", async () => {
  const terminal = startTerminal(process.execPath, [
    "-e",
    'process.stderr.write("to stderr\\n"); process.stdout.write("tty " + process.stdout.isTTY + "\\n"); process.exit(4)',
  ]);
  const ended = await terminal.exited;
  assert.equal(ended.code, 4);
  assert.match(ended.transcript, /tty true/);
  assert.doesNotMatch(ended.transcript, /to stderr/);
  assert.equal(ended.stderr, "to stderr\n");
});

test("runs the program through the caller's sh line", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fidant-terminal-test-"));
  try {
    const out = join(dir, "out");
    const terminal = startTerminal(
      process.execPath,
      [
        "-e",
        'process.stdout.write("to stdout\\n"); process.stderr.write("tty " + process.stderr.isTTY + "\\n"); process.exit(4)',
      ],
      { wrap: `exec "$@" >${shellQuote(out)}` },
    );
    const ended = await terminal.exited;
    assert.equal(ended.code, 4);
    assert.match(ended.transcript, /tty true/);
    assert.doesNotMatch(ended.transcript, /to stdout/);
    assert.equal(ended.stderr, "");
    assert.equal(await readFile(out, "utf8"), "to stdout\n");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("kill ends script, its cat and the program", async () => {
  const terminal = startTerminal(process.execPath, ["-e", program]);
  const pid = Number((await terminal.waitFor(/pid (\d+)/, guard))[1]);
  await terminal.waitFor(/^raw$/m, guard);
  const ended = await terminal.kill();
  assert.notEqual(ended.code, 0);
  assert.equal(await gone(pid), true, "the program has ended");
  assert.equal(await gone(-(terminal.child.pid ?? 0)), true, "script and its cat have ended");
  await assert.rejects(terminal.press("x"));
});

test("a waitFor rejects once the program exits without a match, with fragments masked", async () => {
  const terminal = startTerminal(process.execPath, [
    "-e",
    'console.log("https://x.test/r/id#secretkey"); process.exit(3)',
  ]);
  await assert.rejects(terminal.waitFor(/never/, guard), (error: Error) => {
    assert.match(error.message, /exited before/);
    assert.match(error.message, /https:\/\/x\.test\/r\/id#…/);
    assert.doesNotMatch(error.message, /secretkey/);
    return true;
  });
  assert.equal((await terminal.exited).code, 3);
});

test("withoutKey masks the secret and every URL fragment, and maskError an error", () => {
  assert.equal(withoutKey("k1 and https://x/r/1#k1", "k1"), "… and https://x/r/1#…");
  assert.equal(withoutKey("no secret yet", ""), "no secret yet");
  const error = new Error("got k1");
  maskError(error, "k1");
  assert.equal(error.message, "got …");
  assert.doesNotMatch(error.stack ?? "", /k1/);
});

test("withoutKey and maskError also mask the names they are given", () => {
  assert.equal(
    withoutKey("sending f.bin to https://x/r/1#k1", "k1", ["f.bin"]),
    "sending <name> to https://x/r/1#…",
  );
  const error = new Error("no match within 30000 ms: f.bin · bob");
  maskError(error, "", ["f.bin"]);
  assert.equal(error.message, "no match within 30000 ms: <name> · bob");
  assert.doesNotMatch(error.stack ?? "", /f\.bin/);
});

test("maskError masks each error in an AggregateError, nested ones too", () => {
  const inner = new Error("got k1");
  maskError(new AggregateError([new AggregateError([inner])]), "k1");
  assert.equal(inner.message, "got …");
});

test("unkeyed masks every URL fragment", () => {
  assert.equal(
    unkeyed("a https://x/r/1#k1 b\nhttps://x/r/2#k2\t"),
    "a https://x/r/1#… b\nhttps://x/r/2#…\t",
  );
});

test("builds script's argv for macOS and for util-linux", () => {
  assert.deepEqual(scriptArgv("/bin/node", ["-e", "a b"], "darwin"), [
    "-q",
    "/dev/null",
    "/bin/node",
    "-e",
    "a b",
  ]);
  assert.deepEqual(scriptArgv("/bin/node", ["it's"], "linux"), [
    "-q",
    "-e",
    "-c",
    `'/bin/node' 'it'\\''s'`,
    "/dev/null",
  ]);
  assert.equal(shellQuote(""), "''");
});

test("driveTerminal kills through its function only while the child runs", async () => {
  const child = spawn("sh", ["-c", "cat >/dev/null"], { stdio: ["pipe", "pipe", "pipe"] });
  let kills = 0;
  const terminal = driveTerminal(child, () => {
    kills += 1;
    child.kill("SIGKILL");
    // A kill that fails, as one does when script has just exited, still ends in `exited`.
    throw new Error("already gone");
  });
  const ended = await terminal.kill();
  assert.equal(ended.signal, "SIGKILL");
  await terminal.kill();
  assert.equal(kills, 1);
  await assert.rejects(terminal.press("x"), /has exited/);
});

test("readStderr gives the file's text, or nothing when it is missing, and removes its directory", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fidant-terminal-test-"));
  await writeFile(join(dir, "stderr"), "a warning\n");
  assert.equal(await readStderr(join(dir, "stderr"), dir)(), "a warning\n");
  await assert.rejects(stat(dir), { code: "ENOENT" });

  const empty = await mkdtemp(join(tmpdir(), "fidant-terminal-test-"));
  assert.equal(await readStderr(join(empty, "stderr"), empty)(), "");
  await assert.rejects(stat(empty), { code: "ENOENT" });

  // A directory where the file should be is not a missing file: the read fails, not passes empty.
  const odd = await mkdtemp(join(tmpdir(), "fidant-terminal-test-"));
  await assert.rejects(readStderr(odd, odd)(), { code: "EISDIR" });
  await assert.rejects(stat(odd), { code: "ENOENT" });
});

test("readStderr keeps the text it read when the directory can't be removed", {
  skip: process.getuid?.() === 0 ? "root removes it anyway" : false,
}, async () => {
  const parent = await mkdtemp(join(tmpdir(), "fidant-terminal-test-"));
  const dir = join(parent, "run");
  await mkdir(dir);
  await writeFile(join(dir, "stderr"), "a warning\n");
  // Without write permission on the parent, `dir` can't be removed.
  await chmod(parent, 0o500);
  try {
    assert.equal(await readStderr(join(dir, "stderr"), dir)(), "a warning\n");
  } finally {
    await chmod(parent, 0o700);
    await rm(parent, { recursive: true, force: true });
  }
});

test("driveTerminal rejects exited and kill when the program's stderr can't be read", async () => {
  const child = spawn("sh", ["-c", "exit 0"], { stdio: ["pipe", "pipe", "pipe"] });
  const terminal = driveTerminal(
    child,
    () => {},
    async () => {
      throw new Error("unreadable");
    },
  );
  await assert.rejects(terminal.exited, /unreadable/);
  await assert.rejects(terminal.kill(), /unreadable/);
});
