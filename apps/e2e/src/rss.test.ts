import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import { descendants, exited, parsePs, sampleRss } from "./rss.ts";

// The worker (100) runs Chromium; the runner (50), the server (200) and another Chrome (900) don't count.
const ps = `
    1     0 Ss    9000 /sbin/launchd
   50     1 S    70000 node
  100    50 S    40000 /usr/local/bin/node
  200    50 S    30000 /usr/local/bin/node
  300   100 S    80000 /Users/me/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell
  301   300 S    20000 chrome-headless
  302   301 S     5000 chrome-headless
  900     1 S    50000 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome
garbage line
`;

test("parses ps output, with RSS in bytes and spaces in the command", () => {
  const processes = parsePs(ps);
  assert.equal(processes.length, 8);
  assert.deepEqual(processes[1], {
    pid: 50,
    ppid: 1,
    state: "S",
    rssBytes: 70000 * 1024,
    command: "node",
  });
  assert.deepEqual(processes.at(-1), {
    pid: 900,
    ppid: 1,
    state: "S",
    rssBytes: 50000 * 1024,
    command: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  });
});

test("counts every process below the worker, and nothing above or beside it", () => {
  const pids = descendants(parsePs(ps), 100).map((info) => info.pid);
  assert.deepEqual(
    pids.sort((a, b) => a - b),
    [300, 301, 302],
  );
  assert.deepEqual(descendants(parsePs(ps), 302), []);
});

// Seen under load on macOS: earlier ps runs, exited but not yet reaped, listed under the parent's name.
test("tells exited and exiting processes from live ones", () => {
  const states = parsePs(`
  10  1 ?NE       0 (node)
  11  1 Z         0 ps <defunct>
  12  1 X         0 ps
  13  1 RN     2000 ps
  14  1 SN    39000 /usr/local/bin/node
  15  1 Ssl   12000 node
  16  1 S<    12000 node
`).map((info) => [info.pid, exited(info)]);
  assert.deepEqual(states, [
    [10, true],
    [11, true],
    [12, true],
    [13, false],
    [14, false],
    [15, false],
    [16, false],
  ]);
});

// The interval is mocked so a slow machine can't add samples; the ps runs are real.
test("sums the RSS of a child process with this platform's ps", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"]);
  await once(child, "spawn");
  try {
    const window = await (await sampleRss()).end();
    assert.equal(window.processes, 1);
    assert.equal(window.samples, 2);
    assert.ok(window.baselineBytes > 0);
    assert.ok(window.peakBytes >= window.baselineBytes);
  } finally {
    child.kill();
  }
});

test("with a root, sums that process alone and leaves out its siblings", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"]);
  const sibling = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"]);
  try {
    await Promise.all([once(child, "spawn"), once(sibling, "spawn")]);
    const window = await (await sampleRss(child.pid)).end();
    assert.equal(window.processes, 1);
    assert.ok(window.baselineBytes > 0);
  } finally {
    child.kill();
    sibling.kill();
  }
});

test("samples every second, never two at once, until the window ends", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const rss = await sampleRss();
  t.mock.timers.tick(1_000);
  t.mock.timers.tick(1_000);
  assert.equal((await rss.end()).samples, 3);
});

test("keeps a sample that failed between ticks for end() to throw", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const rss = await sampleRss();
  const path = process.env.PATH;
  process.env.PATH = "/nonexistent";
  try {
    t.mock.timers.tick(1_000);
  } finally {
    process.env.PATH = path;
  }
  await assert.rejects(rss.end(), { code: "ENOENT" });
});
