import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_FROM_LENGTH, metaFits } from "@fidant/transfer/frames";
import { fromProblem } from "./from-problem.ts";

const item = (name: string) => ({ name, type: "text/plain", size: 1 });

test("a plain name with items that fit is fine", () => {
  assert.equal(fromProblem("Åsa", [item("a.txt"), undefined, null]), "");
  assert.equal(fromProblem("", []), "");
});

test("characters the frames refuse make the name unsafe, before any length check", () => {
  assert.equal(fromProblem("a\nb", [item("a.txt")]), "unsafe");
});

test("a name that pushes any item's metadata over the limit is too long", () => {
  // The longest file name whose metadata fits with no sender's name.
  let length = 1;
  while (metaFits(item("x".repeat(length + 1)))) {
    length++;
  }
  const long = item("x".repeat(length));
  const from = "y".repeat(MAX_FROM_LENGTH);
  assert.equal(fromProblem(from, [long]), "tooLong");
  assert.equal(fromProblem(from, [item("a.txt"), long]), "tooLong");
  assert.equal(fromProblem(from, [item("a.txt")]), "");
});
