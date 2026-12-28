import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { OPEN_SCRIPT, redirectPage } from "./open-browser.ts";

const URL_WITH_TOKEN = "https://fidant.test/send/file#local=4321.the-token";
const posix = { skip: process.platform === "win32", timeout: 20_000 };

// Stands in for osascript and xdg-open: writes down its arguments, its stdin, and the mode and
// content of a file it is given.
const STUB = `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
const file = args.find((arg) => arg.endsWith("open.html"));
const mode = (path) => (fs.statSync(path).mode & 0o777).toString(8);
const seen = { args, stdin: process.env.READ_STDIN ? fs.readFileSync(0, "utf8") : "" };
if (file) {
  Object.assign(seen, {
    file,
    page: fs.readFileSync(file, "utf8"),
    modes: [mode(file), mode(require("node:path").dirname(file))],
  });
}
fs.writeFileSync(process.env.SEEN + ".part", JSON.stringify(seen));
fs.renameSync(process.env.SEEN + ".part", process.env.SEEN);
process.exit(Number(process.env.STUB_EXIT ?? 0));
`;

/** Runs openBrowser in a process of its own: "taken" on its stdin settles `taken`, "exit" ends it. */
async function run(t: TestContext, platform: string, env: Record<string, string> = {}) {
  const dir = await mkdtemp(join(tmpdir(), "fidant-open-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const home = join(dir, "home");
  mkdirSync(home);
  for (const name of ["osascript", "xdg-open"]) {
    writeFileSync(join(dir, name), STUB, { mode: 0o755 });
  }
  const seenPath = join(dir, "seen.json");
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { openBrowser } from ${JSON.stringify(new URL("./open-browser.ts", import.meta.url).href)};
const taken = new Promise((resolve) => {
  process.stdin.on("data", (said) => (String(said) === "exit" ? process.exit(1) : resolve()));
});
openBrowser(${JSON.stringify(URL_WITH_TOKEN)}, taken, console.error, ${JSON.stringify(platform)});
setInterval(() => {}, 1000);`,
    ],
    { env: { PATH: dir, HOME: home, SEEN: seenPath, ...env }, stdio: ["pipe", "ignore", "pipe"] },
  );
  t.after(() => child.kill("SIGKILL"));
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const until = async (what: () => boolean) => {
    while (!what()) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  if (env.HOME) {
    return { child, home, seen: undefined, seenPath, until, stderr: () => stderr };
  }
  await until(() => existsSync(seenPath));
  const seen = JSON.parse(readFileSync(seenPath, "utf8"));
  return { child, home, seen, seenPath, until, stderr: () => stderr };
}

test("the redirect goes to the address, loads nothing and escapes it", () => {
  const page = redirectPage('https://a"b&c.test/send/file#local=1.t');
  assert.match(page, /content="default-src 'none'"/);
  assert.match(
    page,
    /http-equiv="refresh" content="0;url=https:\/\/a&quot;b&amp;c\.test\/send\/file#local=1\.t"/,
  );
  assert.doesNotMatch(page, /a"b/);
});

test("on macOS the address reaches osascript on its stdin and in no argument", posix, async (t) => {
  const { home, seen } = await run(t, "darwin", { READ_STDIN: "1" });
  assert.equal(seen.stdin, URL_WITH_TOKEN);
  assert.doesNotMatch(JSON.stringify(seen.args), /the-token/);
  assert.deepEqual(readdirSync(home), []);
});

test(
  "on Linux xdg-open gets a file only this user can read, gone once a page has the file",
  posix,
  async (t) => {
    const { child, home, seen, until } = await run(t, "linux");
    assert.deepEqual(seen.args, [seen.file]);
    assert.deepEqual(seen.modes, ["600", "700"]);
    assert.equal(seen.page, redirectPage(URL_WITH_TOKEN));
    assert.match(seen.file.slice(home.length), /^\/fidant-[^/]+\/open\.html$/);
    child.stdin.write("taken");
    await until(() => readdirSync(home).length === 0);
  },
);

test(
  "on Linux the file goes when the CLI exits before a page took the handed file",
  posix,
  async (t) => {
    const { child, home, stderr } = await run(t, "linux");
    assert.equal(readdirSync(home).length, 1);
    assert.match(stderr(), /^If Fidant's page doesn't show, .* --no-open\.\n$/);
    child.stdin.write("exit");
    assert.deepEqual(await once(child, "exit"), [1, null]);
    assert.deepEqual(readdirSync(home), []);
  },
);

test(
  "on Linux without a home folder the address is printed and no program gets it",
  posix,
  async (t) => {
    const { seenPath, stderr, until } = await run(t, "linux", { HOME: "/nonexistent/home" });
    await until(() => stderr().includes(`Open this address yourself:\n  ${URL_WITH_TOKEN}`));
    // A real wait: a program started with the address would write down its arguments by now.
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(existsSync(seenPath), false);
  },
);

test("the macOS script opens nothing but an https address", {
  skip: process.platform !== "darwin",
}, () => {
  // No app opens this scheme, so nothing opens even if the script's check goes missing.
  for (const input of ["", "fidant-test-opens-nothing://https://x"]) {
    const { status } = spawnSync("osascript", ["-l", "JavaScript", "-e", OPEN_SCRIPT], { input });
    assert.equal(status, 2, input);
  }
});

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"] as const) {
  test(`${signal} removes the file and ends the CLI by that signal`, posix, async (t) => {
    const { child, home } = await run(t, "linux");
    assert.equal(readdirSync(home).length, 1);
    child.kill(signal);
    assert.deepEqual(await once(child, "exit"), [null, signal]);
    assert.deepEqual(readdirSync(home), []);
  });
}

for (const [platform, env] of [
  ["darwin", { READ_STDIN: "1", STUB_EXIT: "1" }],
  ["linux", { STUB_EXIT: "3" }],
] as const) {
  test(
    `when no browser opens on ${platform}, the address is there to open by hand`,
    posix,
    async (t) => {
      const { stderr, until } = await run(t, platform, env);
      await until(() => stderr().includes(`Open this address yourself:\n  ${URL_WITH_TOKEN}`));
    },
  );
}
