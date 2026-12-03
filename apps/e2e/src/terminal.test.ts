import assert from "node:assert/strict";
import { test } from "node:test";
import { scriptArgv, shellQuote, startTerminal } from "./terminal.ts";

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

test("a waitFor rejects once the program exits without a match", async () => {
  const terminal = startTerminal(process.execPath, ["-e", "process.exit(3)"]);
  await assert.rejects(terminal.waitFor(/never/, guard), /exited before/);
  assert.equal((await terminal.exited).code, 3);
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
