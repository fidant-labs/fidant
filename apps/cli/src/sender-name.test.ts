import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_FROM_LENGTH } from "@fidant/transfer/frames";
import { fromProblem } from "./sender-name.ts";

const file = { name: "dump.sql", type: "application/sql", size: 5 };

test("a plain name, a single space of any kind and no name at all pass", () => {
  for (const from of ["Anna", "Anna Berg", "Anna Berg", "", "x".repeat(MAX_FROM_LENGTH)]) {
    assert.equal(fromProblem(file, from), undefined, from);
  }
});

test("refuses what the page refuses, in its words", () => {
  for (const from of ["A‮na", "ㅤ", "Anna   Berg", "A\u0007"]) {
    assert.match(fromProblem(file, from) ?? "", /characters that can't be sent/, from);
  }
  assert.match(fromProblem(file, "x".repeat(MAX_FROM_LENGTH + 1)) ?? "", /Your name is too long/);
});

test("refuses a name that doesn't fit in META with the file's name", () => {
  const from = "x".repeat(MAX_FROM_LENGTH);
  let long = file;
  while (fromProblem(long, from) === undefined) {
    long = { ...long, name: `n${long.name}` };
  }
  assert.equal(fromProblem(long, ""), undefined);
  assert.equal(
    fromProblem(long, from),
    "Your name and a file name are too long together. Shorten your name or rename that file.",
  );
});
