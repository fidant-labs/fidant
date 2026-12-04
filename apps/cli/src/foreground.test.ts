import assert from "node:assert/strict";
import { test } from "node:test";
import { isForeground, type RunProgram } from "./foreground.ts";

const answers =
  (out: string): RunProgram =>
  () =>
    out;

test("asks ps for the process's group and its terminal's foreground group", () => {
  const calls: [string, string[]][] = [];
  isForeground(4242, (file, args) => {
    calls.push([file, args]);
    return "100 100\n";
  });
  assert.deepEqual(calls, [["ps", ["-o", "pgid=", "-o", "tpgid=", "-p", "4242"]]]);
});

test("is in the foreground when the two groups are the same", () => {
  assert.equal(isForeground(1, answers(" 4711  4711\n")), true);
});

test("is not in the foreground when the terminal's foreground group is another", () => {
  assert.equal(isForeground(1, answers("4711 4800\n")), false);
});

test("is not in the foreground without a terminal (tpgid 0 or -1)", () => {
  assert.equal(isForeground(1, answers("4711 0\n")), false);
  assert.equal(isForeground(1, answers("4711 -1\n")), false);
});

test("is not in the foreground when ps fails or prints something else", () => {
  const fails: RunProgram = () => {
    throw new Error("spawn ps ENOENT");
  };
  assert.equal(isForeground(1, fails), false);
  for (const out of ["", "\n", "4711\n", "4711 4711 4711\n", "abc abc\n", "0 0\n"]) {
    assert.equal(isForeground(1, answers(out)), false, JSON.stringify(out));
  }
});

test("asks the real ps without throwing", () => {
  assert.equal(typeof isForeground(process.pid), "boolean");
});
