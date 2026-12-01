import assert from "node:assert/strict";
import { test } from "node:test";
import { printable } from "./printable.ts";

test("replaces control and format characters and keeps the rest", () => {
  assert.equal(printable("a\x1b[2Jb\x07c\nd​e‮f\x9b"), "a?[2Jb?c?d?e?f?");
  assert.equal(printable("Åsa 名前 🙂.txt"), "Åsa 名前 🙂.txt");
});
