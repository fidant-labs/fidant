import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decodeFields,
  encodeFields,
  type Field,
  MAX_LABEL_LENGTH,
  sameFields,
  singleField,
  UnknownFieldKindError,
} from "./form.ts";
import { FORM_PADDED_BYTES, padJson } from "./frames.ts";

function body(value: unknown): Uint8Array {
  const out = padJson(value, FORM_PADDED_BYTES);
  assert.ok(out);
  return out;
}

test("a form round-trips through a body of exactly FORM_PADDED_BYTES", () => {
  for (const field of [
    { kind: "file", label: "Your passport" },
    { kind: "text", label: "x".repeat(MAX_LABEL_LENGTH) },
  ] satisfies Field[]) {
    const encoded = encodeFields([field]);
    assert.equal(encoded.length, FORM_PADDED_BYTES);
    assert.deepEqual(decodeFields(encoded), [field]);
  }
});

test("encodeFields refuses invalid forms", () => {
  const bad: Field[][] = [
    [],
    [
      { kind: "file", label: "a" },
      { kind: "text", label: "b" },
    ],
    [{ kind: "file", label: "" }],
    [{ kind: "file", label: "x".repeat(MAX_LABEL_LENGTH + 1) }],
    [{ kind: "file", label: "a‮b" }],
    [{ kind: "choice" as Field["kind"], label: "a" }],
  ];
  for (const fields of bad) {
    assert.throws(() => encodeFields(fields), /invalid form/);
  }
});

test("decodeFields refuses malformed bodies", () => {
  const malformed = [
    {},
    "file",
    [],
    ["file"],
    [[1, "a"]],
    [["file"]],
    [["file", ""]],
    [["file", 5]],
    [["file", "x".repeat(MAX_LABEL_LENGTH + 1)]],
    [["file", "a‮b"]],
    [["file", "a", "extra"]],
  ];
  for (const value of malformed) {
    assert.throws(
      () => decodeFields(body(value)),
      (e: unknown) => e instanceof Error && !(e instanceof UnknownFieldKindError),
      JSON.stringify(value),
    );
  }
  const text = new TextEncoder().encode("[[");
  const broken = new Uint8Array(FORM_PADDED_BYTES);
  new DataView(broken.buffer).setUint16(0, text.length);
  broken.set(text, 2);
  assert.throws(() => decodeFields(broken), SyntaxError);
  const padded = encodeFields([{ kind: "file", label: "a" }]);
  assert.throws(() => decodeFields(padded.subarray(1)), /FORM body has the wrong length/);
  padded[FORM_PADDED_BYTES - 1] = 1;
  assert.throws(() => decodeFields(padded), /FORM padding is not zeros/);
});

test("decodeFields takes more fields than MAX_FIELDS, for the caller to refuse", () => {
  assert.deepEqual(
    decodeFields(
      body([
        ["file", "a"],
        ["text", "b"],
      ]),
    ),
    [
      { kind: "file", label: "a" },
      { kind: "text", label: "b" },
    ],
  );
});

test("decodeFields says a kind it doesn't know needs a newer version", () => {
  assert.throws(() => decodeFields(body([["choice", "Size", ["S", "M"]]])), UnknownFieldKindError);
});

test("singleField and sameFields", () => {
  const a: Field = { kind: "file", label: "Report" };
  assert.deepEqual(singleField([a]), a);
  assert.equal(singleField([a, a]), undefined);
  assert.equal(sameFields([a], [{ ...a }]), true);
  assert.equal(sameFields([a], [{ ...a, kind: "text" }]), false);
  assert.equal(sameFields([a], [{ ...a, label: "Other" }]), false);
  assert.equal(sameFields([a], [a, a]), false);
});
