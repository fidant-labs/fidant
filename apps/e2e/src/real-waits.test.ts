import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

// A spec waits for a page timer through `page.clock`. A real wait is only for a timer on the
// server or in the network, or to show that a message doesn't arrive, and the line before it
// names that timer or message (README, "Writing a test"). This sees `waitForTimeout` only: a
// long `expect` timeout used as a wait is for the review to catch.

const tests = new URL("../tests/", import.meta.url);

/** The line numbers of each `waitForTimeout` without a `// real wait: <reason>` line before it. */
const unmarked = (source: string) =>
  source
    .split("\n")
    .flatMap((line, i, lines) =>
      line.includes("waitForTimeout") && !/^\s*\/\/ real wait: \S/.test(lines[i - 1] ?? "")
        ? [i + 1]
        : [],
    );

test("the check finds a waitForTimeout without its comment", () => {
  const call = "  await page.waitForTimeout(500);";
  const marked = `  // real wait: the server's warm-up\n${call}`;
  assert.deepEqual(unmarked(marked), []);
  assert.deepEqual(unmarked(call), [1]);
  assert.deepEqual(unmarked(`  // waits a bit\n${call}`), [2]);
  assert.deepEqual(unmarked(`  // real wait: \n${call}`), [2]);
  assert.deepEqual(unmarked(`${marked}\n${call}`), [3]);
});

test("every waitForTimeout in a spec names its timer or message", () => {
  const found = readdirSync(tests, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".ts"))
    .flatMap((name) =>
      unmarked(readFileSync(new URL(name, tests), "utf8")).map((line) => `${name}:${line}`),
    );
  assert.deepEqual(
    found,
    [],
    "use page.clock, or put `// real wait: <timer or message>` on the line before",
  );
});
