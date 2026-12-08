import assert from "node:assert/strict";
import { test } from "node:test";
import type { Field } from "@fidant/transfer/form";
import { formFits } from "@fidant/transfer/form";
import { formWhy } from "./form-why.ts";

const choice = (options: string[]): Field => ({
  kind: "choice",
  label: "Size",
  multi: false,
  options,
});

test("formWhy names the first thing that keeps the form from going", () => {
  const file: Field = { kind: "file", label: "Contract" };
  assert.equal(formWhy([]), "needField");
  assert.equal(formWhy([{ kind: "text", label: "" }]), "needLabel");
  assert.equal(formWhy([choice([])]), "noOptions");
  assert.equal(formWhy([choice(["S", ""])]), "needOption");
  assert.equal(formWhy([choice(["S", "M   L"])]), "badOption");
  assert.equal(formWhy([choice(["S", "S"])]), "sameOption");
  assert.equal(formWhy([file, choice(["S", "M"])]), "");
});

test("formWhy refuses a form that doesn't fit FORM", () => {
  const long = (i: number) => `${i}`.padEnd(60, "é");
  const options = Array.from({ length: 40 }, (_, i) => long(i));
  assert.equal(formWhy([choice(options)]), "tooBig");
  // Over MAX_OPTIONS, though short enough to fit.
  assert.equal(formWhy([choice(Array.from({ length: 51 }, (_, i) => `${i}`))]), "tooBig");
});

test("formWhy checks the longer one-person FORM, even for a group", () => {
  const options = [...Array.from({ length: 39 }, (_, i) => `${i}`.padEnd(48, "x")), "xxx"];
  assert.equal(formFits([choice(options)], true), true);
  assert.equal(formFits([choice(options)], false), false);
  assert.equal(formWhy([choice(options)]), "tooBig");
});
