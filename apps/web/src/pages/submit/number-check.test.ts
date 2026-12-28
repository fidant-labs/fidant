import assert from "node:assert/strict";
import { test } from "node:test";
import { holdOf } from "./number-check.ts";

const page = {
  submitted: true,
  check: true,
  matched: false,
  number: "482 913",
  answer: undefined,
};

test("nothing waits for the number before Submit, on Link, or once it matched", () => {
  for (const change of [{ submitted: false }, { check: false }, { matched: true }]) {
    assert.equal(holdOf({ ...page, ...change }), undefined);
  }
});

test("the dialog asks once the connection has a number", () => {
  assert.deepEqual(holdOf({ ...page, number: undefined }), {
    ask: undefined,
    comparable: false,
    differs: false,
  });
  assert.deepEqual(holdOf(page), { ask: "482 913", comparable: false, differs: false });
});

test("Not now and It differs close the dialog and leave Compare number", () => {
  for (const said of ["later", "differs"] as const) {
    assert.deepEqual(holdOf({ ...page, answer: { number: "482 913", said } }), {
      ask: undefined,
      comparable: true,
      differs: said === "differs",
    });
  }
});

test("a new number asks again, and the warning about the old one stays until then", () => {
  const answer = { number: "482 913", said: "differs" } as const;
  assert.deepEqual(holdOf({ ...page, number: undefined, answer }), {
    ask: undefined,
    comparable: false,
    differs: true,
  });
  assert.deepEqual(holdOf({ ...page, number: "111 222", answer }), {
    ask: "111 222",
    comparable: false,
    differs: false,
  });
});
