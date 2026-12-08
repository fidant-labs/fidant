import assert from "node:assert/strict";
import { test } from "node:test";
import { bundleOf, readBundle } from "@fidant/transfer/bundle";
import type { Field } from "@fidant/transfer/form";
import { MAX_TEXT_LENGTH, TEXT_TYPE } from "@fidant/transfer/text-secret";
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

const size: Field = { kind: "choice", label: "Size", multi: false, options: ["S", "M", "L"] };
const extras: Field = {
  kind: "choice",
  label: "Extras",
  multi: true,
  options: ["Hat", "Bag", "Pin"],
};

test("fill gives a lone choice field's picks as one text item", async () => {
  const one = fill([size], ["M"]);
  assert.ok(Array.isArray(one) && one.length === 1);
  assert.equal(one[0]?.type, TEXT_TYPE);
  assert.equal(await one[0]?.text(), "M");
  const several = fill([extras], ["Hat\nPin"]);
  assert.ok(Array.isArray(several) && several.length === 1);
  assert.equal(await several[0]?.text(), "Hat\nPin");
});

test("fill waits until each choice field has a valid pick", () => {
  assert.equal(fill([size], [undefined]), undefined);
  assert.equal(fill([size], [""]), undefined);
  assert.equal(fill([size], ["XL"]), undefined);
  assert.equal(fill([size], ["S\nM"]), undefined);
  assert.equal(fill([extras], ["Pin\nHat"]), undefined);
});

test("fill gives a choice field's picks among other fields", async () => {
  const form = [...fields, extras];
  const filled = fill(form, ["hunter2", contract, "Bag\nPin"]);
  assert.ok(Array.isArray(filled));
  const items = await readBundle(bundleOf(filled), form);
  assert.equal(await items?.[2]?.blob.text(), "Bag\nPin");
});

test("fieldProblem names a file's problem and a text that is too long", () => {
  assert.equal(fieldProblem(undefined), "");
  assert.equal(fieldProblem(""), "");
  assert.equal(fieldProblem("x".repeat(MAX_TEXT_LENGTH)), "");
  assert.equal(fieldProblem("x".repeat(MAX_TEXT_LENGTH + 1)), "textTooLong");
  assert.equal(fieldProblem(contract), "");
  assert.equal(fieldProblem(new File(["x"], "a\u0000b")), "unsafe");
});
