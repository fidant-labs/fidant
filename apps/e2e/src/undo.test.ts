import assert from "node:assert/strict";
import { test } from "node:test";
import { withUndo } from "./undo.ts";

const bodyError = new Error("body");
const undoError = new Error("undo");
const fail = (error: Error) => async () => {
  throw error;
};
const pass = async () => {};

test("reports the body's error first when the undo fails too", async () => {
  await assert.rejects(withUndo([fail(undoError)], fail(bodyError)), (error) => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [bodyError, undoError]);
    return true;
  });
});

test("rethrows the only error as it is", async () => {
  await assert.rejects(withUndo([pass], fail(bodyError)), (error) => error === bodyError);
  await assert.rejects(withUndo([fail(undoError)], pass), (error) => error === undoError);
});

test("resolves when the body and the undo pass", async () => {
  await withUndo([pass], pass);
});

test("runs every undo step in order after the body, past one that fails", async () => {
  const ran: unknown[] = [];
  const steps = [
    (failure: unknown) => {
      ran.push(["first", failure]);
      throw undoError;
    },
    () => ran.push("second"),
  ];
  await assert.rejects(
    withUndo(steps, async () => {
      ran.push("body");
      throw bodyError;
    }),
    AggregateError,
  );
  assert.deepEqual(ran, ["body", ["first", bodyError], "second"]);
});
