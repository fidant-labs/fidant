import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { waitMilliseconds } from "./wait.ts";

test("accepts minutes a timer can hold", () => {
  assert.equal(waitMilliseconds("10"), 600_000);
  assert.equal(waitMilliseconds("0.5"), 30_000);
  assert.equal(waitMilliseconds("35791"), 2_147_460_000);
});

test("accepts a second and more, and nothing shorter", () => {
  // The minutes are not rounded: "0.0167" is 1002 ms, the shortest wait written with
  // four decimals that reaches a second; "0.0166" is 996 ms.
  assert.equal(waitMilliseconds("0.0167"), 0.0167 * 60_000);
  assert.ok((waitMilliseconds("0.0167") ?? 0) >= 1000);
  assert.equal(waitMilliseconds(String(1 / 60)), 1000);
  for (const value of ["0.0166", "0.016", "0.001", "1e-9"]) {
    assert.equal(waitMilliseconds(value), undefined, value);
  }
});

test("refuses zero, negative, non-numeric and too long waits", () => {
  for (const value of ["0", "-1", "abc", "", "Infinity", "35792", "40000"]) {
    assert.equal(waitMilliseconds(value), undefined, value);
  }
});

const main = fileURLToPath(new URL("./main.ts", import.meta.url));

function run(args: string[]): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [main, ...args],
      // GitHub Actions sets CI=true, which refuses --print-links into a pipe.
      { timeout: 5000, env: { ...process.env, CI: "" } },
      (error, _stdout, stderr) =>
        resolve({ code: error ? ((error as { code?: number }).code ?? null) : 0, stderr }),
    );
  });
}

const BOUNDS = /--wait must be at least 1 second and at most 35791 minutes/;

test("the command rejects a --wait the timer would overflow", async () => {
  const result = await run(["--browser", "--no-open", "--wait", "40000", main]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, BOUNDS);
});

test("the command rejects a --wait under a second, with --browser and when sending", async () => {
  for (const args of [
    ["--browser", "--no-open", "--wait", "0.001", main],
    ["-y", "--print-links", "--wait", "0.016", main],
  ]) {
    const result = await run(args);
    assert.equal(result.code, 1, args.join(" "));
    assert.match(result.stderr, BOUNDS);
  }
});
