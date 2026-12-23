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

test("a link's fragment is masked in the body's error and in an undo step's", async () => {
  const failed = (link: string) => async () => {
    throw new Error(`page.goto: failed at ${link}`);
  };
  await assert.rejects(
    withUndo([failed("https://a.test/r/2#STEPKEY")], failed("https://a.test/r/1#BODYKEY")),
    (error: unknown) => {
      assert.ok(error instanceof AggregateError);
      assert.deepEqual(
        error.errors.map((each: Error) => each.message),
        ["page.goto: failed at https://a.test/r/1#…", "page.goto: failed at https://a.test/r/2#…"],
      );
      assert.doesNotMatch(error.errors.map((each: Error) => each.stack).join(), /KEY/);
      return true;
    },
  );
});

test("a DOMException, whose message can't be assigned, is masked and skips no undo step", async () => {
  let undone = false;
  await assert.rejects(
    withUndo(
      [
        () => {
          undone = true;
        },
      ],
      fail(new DOMException("stopped at https://a.test/r/1#BODYKEY", "AbortError")),
    ),
    { name: "AbortError", message: "stopped at https://a.test/r/1#…" },
  );
  assert.equal(undone, true);
});
