import assert from "node:assert/strict";
import { test } from "node:test";
import { EXIT } from "./exit-codes.ts";

/** Node's own exit codes (https://nodejs.org/api/process.html#exit-codes). */
const NODE = [1, 3, 4, 5, 6, 7, 9, 10, 12, 13, 14, 124];

test("the exit codes are distinct", () => {
  const codes = Object.values(EXIT);
  assert.equal(new Set(codes).size, codes.length);
});

test("the exit codes match 0057", () => {
  assert.deepEqual(EXIT, {
    delivered: 0,
    error: 1,
    usage: 2,
    declined: 20,
    failed: 21,
    timeout: 124,
  });
});

test("only error and timeout share a code with Node, with Node's meaning", () => {
  const shared = Object.entries(EXIT)
    .filter(([, code]) => NODE.includes(code))
    .map(([name]) => name);
  assert.deepEqual(shared.sort(), ["error", "timeout"]);
});

test("every exit code stays clear of the shell's 126, 127 and signal exits", () => {
  for (const code of Object.values(EXIT)) {
    assert.ok(Number.isInteger(code) && code >= 0 && code <= 125, `${code}`);
  }
});
