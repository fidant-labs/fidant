import assert from "node:assert/strict";
import { test } from "node:test";
import { bundleOf, readBundle } from "@fidant/transfer/bundle";
import type { Field } from "@fidant/transfer/form";
import { MAX_TEXT_LENGTH } from "@fidant/transfer/text-secret";
import { fieldProblem, fill } from "./form-fill.ts";

const fields: Field[] = [
  { kind: "text", label: "Password" },
  { kind: "file", label: "Contract" },
];
const contract = new File(["signed"], "contract.pdf", { type: "application/pdf" });

test("fill gives every field's item in the form's order", async () => {
  const filled = fill(fields, ["hunter2", contract]);
  assert.ok(Array.isArray(filled));
  const items = await readBundle(bundleOf(filled), fields);
  assert.deepEqual(await Promise.all((items ?? []).map((item) => item.blob.text())), [
    "hunter2",
    "signed",
  ]);
});

test("fill waits until every field is filled and fits", () => {
  assert.equal(fill(fields, ["hunter2", undefined]), undefined);
  assert.equal(fill(fields, ["", contract]), undefined);
  assert.equal(fill(fields, ["x".repeat(MAX_TEXT_LENGTH + 1), contract]), undefined);
  assert.equal(fill(fields, [contract, "hunter2"]), undefined);
  assert.equal(fill(fields, ["hunter2", new File(["x"], "a\u0000b")]), undefined);
});

test("fieldProblem names a file's problem and a text that is too long", () => {
  assert.equal(fieldProblem(undefined), "");
  assert.equal(fieldProblem(""), "");
  assert.equal(fieldProblem("x".repeat(MAX_TEXT_LENGTH)), "");
  assert.equal(fieldProblem("x".repeat(MAX_TEXT_LENGTH + 1)), "textTooLong");
  assert.equal(fieldProblem(contract), "");
  assert.equal(fieldProblem(new File(["x"], "a\u0000b")), "unsafe");
});
