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

test("refuses zero, negative, non-numeric and too long waits", () => {
  for (const value of ["0", "-1", "abc", "", "Infinity", "35792", "40000"]) {
    assert.equal(waitMilliseconds(value), undefined, value);
  }
});

test("the command rejects a --wait the timer would overflow", async () => {
  const main = fileURLToPath(new URL("./main.ts", import.meta.url));
  const result = await new Promise<{ code: number | null; stderr: string }>((resolve) => {
    execFile(
      process.execPath,
      [main, "--browser", "--no-open", "--wait", "40000", main],
      { timeout: 5000 },
      (error, _stdout, stderr) =>
        resolve({ code: error ? ((error as { code?: number }).code ?? null) : 0, stderr }),
    );
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /--wait must be a positive number of minutes/);
});
