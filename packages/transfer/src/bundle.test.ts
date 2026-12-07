import assert from "node:assert/strict";
import { test } from "node:test";
import { BUNDLE_NAME, BUNDLE_TYPE, bundleOf, maxTextBundleBytes, readBundle } from "./bundle.ts";
import type { Field } from "./form.ts";
import { MAX_TEXT_BYTES, TEXT_NAME, TEXT_TYPE, textFile } from "./text-secret.ts";

const fields: Field[] = [
  { kind: "text", label: "Your note" },
  { kind: "file", label: "Your passport" },
  { kind: "file", label: "Empty" },
];

function items(): File[] {
  const text = textFile("hej då");
  assert.ok(text);
  return [
    text,
    new File(["passport bytes"], "passport.pdf", { type: "application/pdf" }),
    new File([], "empty.txt", { type: "" }),
  ];
}

/** A bundle with this manifest, and `body` after it. */
function raw(manifest: unknown, body: BlobPart[] = [], pad = 0): Blob {
  const json = new TextEncoder().encode(JSON.stringify(manifest) + " ".repeat(pad));
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, json.length);
  return new Blob([length, json, ...body]);
}

test("a bundle round-trips, each item under its field's label", async () => {
  const bundle = bundleOf(items());
  assert.equal(bundle.name, BUNDLE_NAME);
  assert.equal(bundle.type, BUNDLE_TYPE);
  const read = await readBundle(new Blob([await bundle.arrayBuffer()]), fields);
  assert.ok(read);
  assert.deepEqual(
    read.map(({ blob: _, ...rest }) => rest),
    [
      { label: "Your note", kind: "text", name: TEXT_NAME, type: TEXT_TYPE, size: 7 },
      {
        label: "Your passport",
        kind: "file",
        name: "passport.pdf",
        type: "application/pdf",
        size: 14,
      },
      { label: "Empty", kind: "file", name: "empty.txt", type: "", size: 0 },
    ],
  );
  assert.deepEqual(await Promise.all(read.map((item) => item.blob.text())), [
    "hej då",
    "passport bytes",
    "",
  ]);
});

test("readBundle refuses a bundle that doesn't answer the form exactly", async () => {
  const text = [TEXT_NAME, TEXT_TYPE, 2];
  const file = ["a.pdf", "application/pdf", 3];
  const two: Field[] = fields.slice(0, 2);
  assert.ok(await readBundle(raw([text, file], ["hi", "abc"]), two), "the valid baseline");
  const cases: [string, Blob][] = [
    ["too short", new Blob([new Uint8Array(3)])],
    ["too few items", raw([text], ["hi"])],
    ["too many items", raw([text, file, file], ["hi", "abc", "abc"])],
    ["kinds swapped", raw([file, text], ["abc", "hi"])],
    ["a file where a text goes", raw([["a.txt", "text/plain", 2], file], ["hi", "abc"])],
    ["a text where a file goes", raw([text, [TEXT_NAME, TEXT_TYPE, 3]], ["hi", "abc"])],
    [
      "text too big",
      raw(
        [[TEXT_NAME, TEXT_TYPE, MAX_TEXT_BYTES + 1], file],
        [new Uint8Array(MAX_TEXT_BYTES + 1), "abc"],
      ),
    ],
    ["unsafe name", raw([text, ["a‮b.pdf", "application/pdf", 3]], ["hi", "abc"])],
    ["sizes short of the blob", raw([text, file], ["hi", "abcd"])],
    ["sizes past the blob", raw([text, file], ["hi", "ab"])],
    ["negative size", raw([text, ["a.pdf", "application/pdf", -1]], ["hi"])],
    ["fractional size", raw([text, ["a.pdf", "application/pdf", 1.5]], ["hi", "a"])],
    ["entry not a triple", raw([text, ["a.pdf", "application/pdf"]], ["hi"])],
    ["manifest not a list", raw({ 0: text, 1: file }, ["hi", "abc"])],
    ["manifest over 16 KiB", raw([text, file], ["hi", "abc"], 16 * 1024)],
  ];
  const garbled = new Uint8Array([0, 0, 0, 4, ...new TextEncoder().encode("[[1,"), 0]);
  cases.push(["garbled manifest", new Blob([garbled])]);
  const badUtf8 = new Uint8Array([0, 0, 0, 4, 0x5b, 0xff, 0x5d, 0x20]);
  cases.push(["manifest not UTF-8", new Blob([badUtf8])]);
  for (const [name, blob] of cases) {
    assert.equal(await readBundle(blob, two), undefined, name);
  }
});

test("maxTextBundleBytes is the size of the largest bundle of texts readBundle takes", async () => {
  const texts: Field[] = [
    { kind: "text", label: "Dish" },
    { kind: "text", label: "Drink" },
  ];
  const entry = [TEXT_NAME, TEXT_TYPE, MAX_TEXT_BYTES];
  const json = JSON.stringify([entry, entry]);
  const largest = raw(
    [entry, entry],
    [new Uint8Array(MAX_TEXT_BYTES), new Uint8Array(MAX_TEXT_BYTES)],
    16 * 1024 - new TextEncoder().encode(json).length,
  );
  assert.ok(await readBundle(largest, texts));
  assert.equal(largest.size, maxTextBundleBytes(texts.length));
});
