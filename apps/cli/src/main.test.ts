import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const main = fileURLToPath(new URL("./main.ts", import.meta.url));

/** Runs the command without a terminal, so the menu stays closed. */
function run(
  args: string[],
  env: NodeJS.ProcessEnv = {},
): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [main, ...args],
      { timeout: 5000, env: { ...process.env, ...env } },
      (error, _stdout, stderr) =>
        resolve({ code: error ? ((error as { code?: number }).code ?? null) : 0, stderr }),
    );
  });
}

// Nothing listens there, so a reach check would fail with another message.
const UNREACHABLE = ["--origin", "https://127.0.0.1:9"];

test("--browser refuses the sender's own options instead of ignoring them", async () => {
  for (const [flag, name] of [
    ["--relay", "--relay"],
    ["--to=Anna", "--to"],
    ["-y", "--no-interactive"],
  ] as const) {
    const result = await run(["--browser", "--no-open", flag, ...UNREACHABLE, main]);
    assert.equal(result.code, 1, flag);
    assert.match(result.stderr, new RegExp(`${name} can't be used with --browser`), flag);
  }
});

test("send is not a subcommand: it counts as a second file", async () => {
  const result = await run(["send", ...UNREACHABLE, main]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /name one file/);
});

test("--to without the menu is refused before the server is checked", async () => {
  const result = await run(["--to", "Anna", ...UNREACHABLE, main]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /--to needs the menu/);
});

test("--no-open without --browser is refused before the server is checked", async () => {
  const result = await run(["--no-open", ...UNREACHABLE, main]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /--no-open only applies with --browser/);
});

test("--version prints the version in package.json and nothing else", async () => {
  const { version } = JSON.parse(
    await readFile(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"),
  ) as { version: string };
  assert.match(version, /^\d+\.\d+\.\d+$/);
  for (const flag of ["--version", "-V"]) {
    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(process.execPath, [main, flag], { timeout: 5000 }, (error, out) =>
        error ? reject(error) : resolve(out),
      );
    });
    assert.equal(stdout, `${version}\n`, flag);
  }
});

test("an unreadable file is refused at once with the reason, in every mode", {
  skip: process.getuid?.() === 0 ? "root reads every file" : false,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), "fidant-main-"));
  try {
    const path = join(dir, "secret.txt");
    await writeFile(path, "no peeking\n");
    await chmod(path, 0o000);
    for (const args of [["--browser", "--no-open"], ["-y"]]) {
      const result = await run([...args, ...UNREACHABLE, path]);
      assert.equal(result.code, 1, args.join(" "));
      assert.equal(result.stderr, `fidant: cannot read ${path}: EACCES\n`, args.join(" "));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("--signaling that isn't a plain wss:// /signal address is refused before the server is checked", async () => {
  for (const value of [
    "ws://fidant.se/signal",
    "wss://fidant.se/other",
    "wss://fidant.se:443/signal",
    "https://fidant.se/signal",
    "nonsense",
  ]) {
    const result = await run(["-y", "--signaling", value, ...UNREACHABLE, main]);
    assert.equal(result.code, 1, value);
    assert.match(result.stderr, /--signaling must be a wss:\/\/ address/, value);
  }
});

test("--signaling with --browser is refused", async () => {
  const result = await run([
    "--browser",
    "--no-open",
    "--signaling",
    "wss://fidant.se/signal",
    ...UNREACHABLE,
    main,
  ]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /--signaling can't be used with --browser/);
});

test("--help lists --signaling", async () => {
  const result = await new Promise<string>((resolve) => {
    execFile(process.execPath, [main, "--help"], { timeout: 5000 }, (_error, stdout) =>
      resolve(stdout),
    );
  });
  assert.match(result, /--signaling <url>/);
  assert.doesNotMatch(result, /not the pages' list/);
});

test("a file name the send page would refuse is refused before the server is checked", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fidant-main-"));
  try {
    for (const name of ["three   spaces.txt", "bell\u0007.txt", "right\u202Eto-left.txt"]) {
      const file = join(dir, name);
      await writeFile(file, "hello");
      const result = await run(["-y", ...UNREACHABLE, file]);
      assert.equal(result.code, 1, name);
      assert.match(result.stderr, /This file name contains characters that can't be sent/, name);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("--from the send page would refuse is refused before the server is checked", async () => {
  for (const [from, problem] of [
    ["x".repeat(101), /Your name is too long/],
    ["right‮to-left", /Your name contains characters that can't be sent/],
    ["ㅤ", /Your name contains characters that can't be sent/],
    ["Anna   Berg", /Your name contains characters that can't be sent/],
  ] as const) {
    const result = await run(["-y", "--from", from, ...UNREACHABLE, main]);
    assert.equal(result.code, 1, from);
    assert.match(result.stderr, problem, from);
  }
});

test("--from is trimmed before it is checked", async () => {
  // Spaces around the name would be three in a row if kept; trimmed, the reach check runs.
  const result = await run(["-y", "--from", "   Anna   ", ...UNREACHABLE, main]);
  assert.equal(result.code, 1);
  assert.doesNotMatch(result.stderr, /Your name/);
  assert.match(result.stderr, /Can't reach/);
});

test("--from with --browser is refused", async () => {
  const result = await run(["--browser", "--no-open", "--from", "Anna", ...UNREACHABLE, main]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /--from can't be used with --browser/);
});

test("--help lists --from", async () => {
  const result = await new Promise<string>((resolve) => {
    execFile(process.execPath, [main, "--help"], { timeout: 5000 }, (_error, stdout) =>
      resolve(stdout),
    );
  });
  assert.match(result, /--from <name>/);
  assert.doesNotMatch(result, /No sender's name/);
});

test("a bad FIDANT_TEST_* setting is refused before the server is checked", async () => {
  for (const env of [
    { FIDANT_TEST_STALL_MS: "0" },
    { FIDANT_TEST_BIND_ADDRESS: "0.0.0.0" },
    { FIDANT_TEST_STALL_MS: "100", FIDANT_TEST_TYPO: "1" },
  ]) {
    const result = await run(["-y", ...UNREACHABLE, main], env);
    assert.equal(result.code, 1, JSON.stringify(env));
    assert.match(result.stderr, /fidant: FIDANT_TEST_/, JSON.stringify(env));
  }
});

test("an unknown FIDANT_TEST_* name alone is ignored", async () => {
  const result = await run(["-y", ...UNREACHABLE, main], { FIDANT_TEST_TYPO: "1" });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Can't reach/);
  assert.doesNotMatch(result.stderr, /FIDANT_TEST_/);
});

test("good FIDANT_TEST_* settings let the command go on to the server check", async () => {
  const result = await run(["-y", ...UNREACHABLE, main], {
    FIDANT_TEST_BIND_ADDRESS: "127.0.0.1",
    FIDANT_TEST_DROP_REMOTE: "direct",
    FIDANT_TEST_STALL_MS: "100",
    FIDANT_TEST_SETUP_TIMEOUT_MS: "5000",
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Can't reach/);
});

test("FIDANT_TEST_* settings are ignored by --browser", async () => {
  // --browser serves the file until its wait ends, here after about a second.
  const result = await run(["--browser", "--no-open", "--wait", "0.02", ...UNREACHABLE, main], {
    FIDANT_TEST_STALL_MS: "0",
  });
  assert.equal(result.code, 1);
  assert.doesNotMatch(result.stderr, /FIDANT_TEST_/);
});

test("--help names no test setting", async () => {
  const result = await new Promise<string>((resolve) => {
    execFile(process.execPath, [main, "--help"], { timeout: 5000 }, (_error, stdout) =>
      resolve(stdout),
    );
  });
  assert.doesNotMatch(result, /FIDANT_TEST|bind address|STALL_MS|SETUP_TIMEOUT/i);
});
