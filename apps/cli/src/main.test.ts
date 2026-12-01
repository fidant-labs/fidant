import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const main = fileURLToPath(new URL("./main.ts", import.meta.url));

/** Runs the command without a terminal, so the menu stays closed. */
function run(args: string[]): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [main, ...args], { timeout: 5000 }, (error, _stdout, stderr) =>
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
