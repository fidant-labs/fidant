import assert from "node:assert/strict";
import { test } from "node:test";
import { errorReason, printable } from "./printable.ts";

test("replaces control and format characters and keeps the rest", () => {
  assert.equal(printable("a\x1b[2Jb\x07c\nd​e‮f\x9b"), "a?[2Jb?c?d?e?f?");
  assert.equal(printable("Åsa 名前 🙂.txt"), "Åsa 名前 🙂.txt");
});

test("an error's reason is its code, or else its message, printable", () => {
  assert.equal(errorReason(Object.assign(new Error("denied"), { code: "EACCES" })), "EACCES");
  assert.equal(errorReason(new Error("bad\x1b[2J")), "bad?[2J");
  assert.equal(errorReason("odd"), "odd");
});
