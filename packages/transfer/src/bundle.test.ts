import assert from "node:assert/strict";
import { test } from "node:test";
import {
  answersChoices,
  BUNDLE_NAME,
  BUNDLE_TYPE,
  type BundleEntry,
  bundleOf,
  bundleSource,
  entriesAnswer,
  isBundle,
  MAX_GROUP_FILES_BYTES,
  MAX_ITEMS,
  maxGroupBundleBytes,
  maxTextBundleBytes,
  readBundle,
} from "./bundle.ts";
import { BundleSink } from "./bundle-sink.ts";
import type { Field } from "./form.ts";
import { MAX_CHUNK_BYTES, paddedLength } from "./frames.ts";
import { ReceiveError, type Sink } from "./receive-file.ts";
import type { FileSource } from "./send-file.ts";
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

test("maxGroupBundleBytes adds MAX_GROUP_FILES_BYTES only for a form with a file field", () => {
  const text: Field = { kind: "text", label: "Name" };
  const file: Field = { kind: "file", label: "Photo" };
  assert.equal(maxGroupBundleBytes([text, text]), maxTextBundleBytes(2));
  assert.equal(maxGroupBundleBytes([text, file]), maxTextBundleBytes(2) + MAX_GROUP_FILES_BYTES);
  assert.equal(MAX_GROUP_FILES_BYTES, 32 * 1024 * 1024);
});

/** `file` as a FileSource that isn't a Blob and fails on an empty or out-of-range slice. */
function source(file: File): FileSource {
  return {
    name: file.name,
    type: file.type,
    size: file.size,
    slice(start, end) {
      assert.ok(0 <= start && start < end && end <= file.size, `slice(${start}, ${end})`);
      return file.slice(start, end);
    },
  };
}

test("bundleSource reads the same bytes as bundleOf, across every boundary", async () => {
  const files = items();
  const expected = new Uint8Array(await bundleOf(files).arrayBuffer());
  const bundle = bundleSource(files.map(source));
  assert.equal(bundle.name, BUNDLE_NAME);
  assert.equal(bundle.type, BUNDLE_TYPE);
  assert.equal(bundle.size, expected.length);
  const read = async (start: number, end: number) =>
    new Uint8Array(await bundle.slice(start, end).arrayBuffer());
  assert.deepEqual(await read(0, bundle.size), expected);
  for (let start = 0; start < bundle.size; start++) {
    for (const end of [start + 1, start + 3, bundle.size]) {
      if (end <= bundle.size) {
        assert.deepEqual(await read(start, end), expected.subarray(start, end), `${start}-${end}`);
      }
    }
  }
});

test("bundleSource keeps clear of the sizes already sent, with a manifest every reader takes", async () => {
  const [, passport, empty] = items() as [File, File, File];
  const form = fields.slice(1);
  const first = bundleSource([passport, empty]);
  const swapped = [empty, passport];
  assert.equal(bundleSource(swapped).size, first.size, "a swap alone keeps the size");
  const bundle = bundleSource(swapped, new Set([first.size, first.size + 1]));
  assert.equal(bundle.size, first.size + 2);

  const bytes = new Uint8Array(await bundle.slice(0, bundle.size).arrayBuffer());
  const read = await readBundle(new Blob([bytes]), form);
  assert.deepEqual(
    read?.map(({ name }) => name),
    ["empty.txt", "passport.pdf"],
  );
  assert.equal(await read?.[1]?.blob.text(), "passport bytes");
  const { sink, opened } = sinkFor(bundle.size, form);
  await sink.write(bytes);
  await sink.close();
  assert.equal(opened.length, 1);
});

test("a lone secret's bundle still pads to MAX_TEXT_BYTES and goes in one chunk", () => {
  const text = textFile("€".repeat(10_000));
  assert.ok(text);
  const bundle = bundleOf([text]);
  assert.equal(paddedLength(bundle.size, MAX_TEXT_BYTES), MAX_TEXT_BYTES);
  assert.equal(paddedLength(bundle.size, MAX_CHUNK_BYTES), MAX_CHUNK_BYTES);
});

/** An item sink that records what happened to it. */
class ItemSink implements Sink {
  parts: Uint8Array[] = [];
  closed = false;
  aborted = false;
  async write(chunk: Uint8Array): Promise<void> {
    assert.ok(chunk.length > 0, "an empty write");
    assert.ok(!this.closed, "a write after close");
    this.parts.push(chunk.slice());
  }
  async close(): Promise<Blob> {
    assert.ok(!this.closed, "a second close");
    this.closed = true;
    return new Blob(this.parts as Uint8Array<ArrayBuffer>[]);
  }
  async abort(): Promise<void> {
    this.aborted = true;
  }
}

/** A BundleSink over `size` bytes whose item sinks are recorded in `opened`. */
function sinkFor(size: number, takes: number | readonly Field[] = 1) {
  const opened: { entries: BundleEntry[]; sinks: ItemSink[] }[] = [];
  const sink = new BundleSink({
    size,
    ...(typeof takes === "number" ? { maxItems: takes } : { fields: takes }),
    open: async (entries) => {
      const sinks = entries.map(() => new ItemSink());
      opened.push({ entries, sinks });
      return sinks;
    },
  });
  return { sink, opened };
}

test("BundleSink reads the header split at every byte and writes the item to its sink", async () => {
  const file = new File(["passport bytes"], "passport.pdf", { type: "application/pdf" });
  const bytes = new Uint8Array(await bundleOf([file]).arrayBuffer());
  for (let split = 1; split < bytes.length; split++) {
    const { sink, opened } = sinkFor(bytes.length);
    // The second part arrives a byte at a time up to the item, then in one piece.
    await sink.write(bytes.subarray(0, split));
    const itemStart = bytes.length - file.size;
    for (let at = split; at < itemStart; at++) {
      await sink.write(bytes.subarray(at, at + 1));
    }
    await sink.write(bytes.subarray(Math.max(split, itemStart)));
    const blob = await sink.close();
    assert.equal(opened.length, 1, `split ${split}`);
    assert.deepEqual(opened[0]?.entries, [
      { name: "passport.pdf", type: "application/pdf", size: 14 },
    ]);
    assert.equal(await blob?.text(), "passport bytes", `split ${split}`);
    assert.equal(opened[0]?.sinks[0]?.closed, true);
  }
});

test("BundleSink keeps every item sink open until close, so an abort after the last byte still discards them", async () => {
  const file = new File(["passport bytes"], "passport.pdf", { type: "application/pdf" });
  const bytes = new Uint8Array(await bundleOf([file]).arrayBuffer());
  const { sink, opened } = sinkFor(bytes.length);
  await sink.write(bytes);
  const item = opened[0]?.sinks[0];
  assert.equal(item?.closed, false, "not closed before END's checksum");
  // A checksum mismatch aborts the bundle after every byte arrived.
  await sink.abort();
  assert.equal(item?.aborted, true);
});

test("BundleSink closes each item's sink on close, empty items included", async () => {
  const files = [...items(), new File(["tail"], "tail.txt", { type: "text/plain" })];
  const bytes = new Uint8Array(await bundleOf(files).arrayBuffer());
  const { sink, opened } = sinkFor(bytes.length, 4);
  for (let at = 0; at < bytes.length; at += 5) {
    await sink.write(bytes.subarray(at, at + 5));
  }
  assert.equal(await sink.close(), undefined, "no lone item");
  const sinks = opened[0]?.sinks ?? [];
  assert.deepEqual(
    sinks.map((s) => s.closed),
    [true, true, true, true],
  );
  assert.deepEqual(await Promise.all(sink.blobs.map((b) => b?.text())), [
    "hej då",
    "passport bytes",
    "",
    "tail",
  ]);
});

const isInvalid = (error: unknown) => error instanceof ReceiveError && error.reason === "invalid";

test("BundleSink refuses a malformed bundle as invalid, before opening or by aborting its item sinks", async () => {
  const file = ["a.pdf", "application/pdf", 3];
  const cases: [string, Blob][] = [
    ["manifest over 16 KiB", raw([file], ["abc"], 16 * 1024)],
    ["more items than allowed", raw([file, file], ["abc", "abc"])],
    ["no items", raw([])],
    ["sizes short of META's size", raw([file], ["abcd"])],
    ["sizes past META's size", raw([file], ["ab"])],
    [
      "text too big",
      raw([[TEXT_NAME, TEXT_TYPE, MAX_TEXT_BYTES + 1]], [new Uint8Array(MAX_TEXT_BYTES + 1)]),
    ],
    ["a file fileProblem refuses", raw([["a‮b.pdf", "application/pdf", 3]], ["abc"])],
    ["entry not a triple", raw([["a.pdf", "application/pdf"]], ["abc"])],
    ["manifest not a list", raw({ 0: file }, ["abc"])],
    ["manifest not UTF-8", new Blob([new Uint8Array([0, 0, 0, 3, 0x5b, 0xff, 0x5d])])],
  ];
  for (const [name, blob] of cases) {
    const { sink, opened } = sinkFor(blob.size);
    await assert.rejects(sink.write(new Uint8Array(await blob.arrayBuffer())), isInvalid, name);
    await sink.abort();
    assert.equal(opened.length, 0, `${name}: no item sink opened`);
  }

  // The stream ends before the item does.
  const whole = new Uint8Array(await raw([file], ["abc"]).arrayBuffer());
  const { sink, opened } = sinkFor(whole.length);
  await sink.write(whole.subarray(0, whole.length - 1));
  await assert.rejects(sink.close(), isInvalid);
  await sink.abort();
  assert.equal(opened[0]?.sinks[0]?.aborted, true);

  // More bytes than the items hold.
  const over = sinkFor(whole.length);
  await assert.rejects(over.sink.write(new Uint8Array([...whole, 0])), isInvalid);
});

test("BundleSink takes up to MAX_ITEMS items, any of them a text", async () => {
  const file = ["a.pdf", "application/pdf", 3];
  const text = [TEXT_NAME, TEXT_TYPE, 2];
  const accepted: [string, Blob, number][] = [
    ["MAX_ITEMS files", raw(Array(MAX_ITEMS).fill(file), Array(MAX_ITEMS).fill("abc")), MAX_ITEMS],
    ["texts among files", raw([text, file, text], ["hi", "abc", "hi"]), 3],
    ["MAX_ITEMS texts", raw(Array(MAX_ITEMS).fill(text), Array(MAX_ITEMS).fill("hi")), MAX_ITEMS],
  ];
  for (const [name, blob, count] of accepted) {
    const { sink, opened } = sinkFor(blob.size, MAX_ITEMS);
    await sink.write(new Uint8Array(await blob.arrayBuffer()));
    await sink.close();
    assert.equal(sink.blobs.length, count, name);
    assert.equal(
      opened[0]?.sinks.every((s) => s.closed),
      true,
      name,
    );
  }
  const refused: [string, Blob][] = [
    ["MAX_ITEMS + 1 files", raw(Array(MAX_ITEMS + 1).fill(file), Array(MAX_ITEMS + 1).fill("abc"))],
    ["MAX_ITEMS + 1 texts", raw(Array(MAX_ITEMS + 1).fill(text), Array(MAX_ITEMS + 1).fill("hi"))],
  ];
  for (const [name, blob] of refused) {
    const { sink, opened } = sinkFor(blob.size, MAX_ITEMS);
    await assert.rejects(sink.write(new Uint8Array(await blob.arrayBuffer())), isInvalid, name);
    assert.equal(opened.length, 0, `${name}: no item sink opened`);
  }
});

const isMismatch = (error: unknown) => error instanceof ReceiveError && error.reason === "mismatch";

test("BundleSink with a form refuses items that don't answer it as a mismatch, before opening any sink", async () => {
  const form: Field[] = [
    { kind: "text", label: "Note" },
    { kind: "text", label: "Code" },
    { kind: "file", label: "ID" },
  ];
  const text = [TEXT_NAME, TEXT_TYPE, 2];
  const file = ["a.pdf", "application/pdf", 3];
  const good = raw([text, text, file], ["hi", "yo", "abc"]);
  const { sink, opened } = sinkFor(good.size, form);
  await sink.write(new Uint8Array(await good.arrayBuffer()));
  await sink.close();
  assert.deepEqual(await Promise.all(sink.blobs.map((b) => b?.text())), ["hi", "yo", "abc"]);
  assert.equal(opened.length, 1);

  const refused: [string, Blob][] = [
    ["one item short", raw([text, text], ["hi", "yo"])],
    ["one item over", raw([text, text, file, file], ["hi", "yo", "abc", "abc"])],
    ["a file for a text", raw([text, file, file], ["hi", "abc", "abc"])],
    ["a text for a file", raw([text, text, text], ["hi", "yo", "hi"])],
    ["another order", raw([file, text, text], ["abc", "hi", "yo"])],
    ["sizes short of META's size", raw([text, text, file], ["hi", "yo", "abcd"])],
    ["sizes past META's size", raw([text, text, file], ["hi", "yo", "ab"])],
    [
      "a text over its limit",
      raw(
        [text, [TEXT_NAME, TEXT_TYPE, MAX_TEXT_BYTES + 1], file],
        ["hi", new Uint8Array(MAX_TEXT_BYTES + 1), "abc"],
      ),
    ],
    ["a name fileProblem refuses", raw([text, text, ["a\u202eb", "", 3]], ["hi", "yo", "abc"])],
    ["no manifest", new Blob([new Uint8Array([0, 0, 0, 1, 0x5b, 1, 2, 3])])],
    ["a manifest over 16 KiB", raw([text, text, file], ["hi", "yo", "abc"], 16 * 1024)],
  ];
  for (const [name, blob] of refused) {
    const { sink, opened } = sinkFor(blob.size, form);
    await assert.rejects(sink.write(new Uint8Array(await blob.arrayBuffer())), isMismatch, name);
    assert.equal(opened.length, 0, `${name}: no item sink opened`);
  }
});

test("BundleSink with a form refuses a bundle that ends early or runs past its items as a mismatch", async () => {
  const good = raw([["a.pdf", "application/pdf", 3]], ["abc"]);
  const bytes = new Uint8Array(await good.arrayBuffer());
  const form: Field[] = [{ kind: "file", label: "ID" }];
  const short = sinkFor(good.size, form).sink;
  await short.write(bytes.subarray(0, -1));
  await assert.rejects(short.close(), isMismatch);
  const long = sinkFor(good.size, form).sink;
  await long.write(bytes);
  await assert.rejects(long.write(new Uint8Array(1)), isMismatch);
});

test("BundleSink refuses a pick its choice field doesn't offer once it is in, before any file is kept", async () => {
  const size: Field = { kind: "choice", label: "Size", multi: false, options: ["S", "M"] };
  const file: Field = { kind: "file", label: "Photo" };
  const photo = ["a.jpg", "image/jpeg", 3];
  const pick = (text: string) => [TEXT_NAME, TEXT_TYPE, text.length];
  const good = raw([pick("M"), photo], ["M", "abc"]);
  const right = sinkFor(good.size, [size, file]);
  await right.sink.write(new Uint8Array(await good.arrayBuffer()));
  assert.equal(right.opened[0]?.sinks[1]?.closed, false, "the file waits for END's checksum");
  await right.sink.close();
  assert.deepEqual(await Promise.all(right.sink.blobs.map((b) => b?.text())), ["M", "abc"]);

  // An empty pick has no bytes to write, and is refused as soon as the list is in.
  for (const wrong of ["X", ""]) {
    const first = raw([pick(wrong), photo], [wrong, "abc"]);
    const early = sinkFor(first.size, [size, file]);
    await assert.rejects(early.sink.write(new Uint8Array(await first.arrayBuffer())), isMismatch);
    assert.deepEqual(early.opened[0]?.sinks[1]?.parts, [], "no byte of the file was written");

    const last = raw([photo, pick(wrong)], ["abc", wrong]);
    const late = sinkFor(last.size, [file, size]);
    await assert.rejects(late.sink.write(new Uint8Array(await last.arrayBuffer())), isMismatch);
    await late.sink.abort();
    const kept = late.opened[0]?.sinks[0];
    assert.deepEqual([kept?.closed, kept?.aborted], [false, true], "the file is discarded");
  }
});

test("a bundle whose second file can't be closed discards the first one too", async () => {
  const file = ["a.pdf", "application/pdf", 3];
  const bytes = new Uint8Array(await raw([file, file], ["abc", "abc"]).arrayBuffer());
  const log: string[] = [];
  const item = (name: string, close: () => Promise<undefined>): Sink => ({
    write: async () => {},
    close,
    abort: async () => void log.push(`abort ${name}`),
    discard: async () => void log.push(`discard ${name}`),
  });
  const sink = new BundleSink({
    size: bytes.length,
    maxItems: 2,
    open: async () => [
      item("1", async () => undefined),
      item("2", () => Promise.reject(new Error("disk full"))),
    ],
  });
  await sink.write(bytes);
  await assert.rejects(sink.close(), /disk full/);
  await sink.abort();
  assert.deepEqual(log, ["discard 1", "discard 2"]);
});

test("BundleSink.abort rejects a write waiting for the item sinks, and discards them when they come", async () => {
  const bytes = new Uint8Array(await raw([["a.pdf", "application/pdf", 3]], ["abc"]).arrayBuffer());
  let resolve: (sinks: Sink[]) => void = () => {};
  const sink = new BundleSink({
    size: bytes.length,
    maxItems: 1,
    open: () => new Promise((r) => (resolve = r)),
  });
  const writing = sink.write(bytes);
  await sink.abort();
  await assert.rejects(writing);
  const late = new ItemSink();
  resolve([late]);
  await new Promise((r) => setTimeout(r));
  assert.equal(late.aborted, true);
});

test("isBundle takes only a bundle's fixed name and type", () => {
  assert.equal(isBundle({ name: BUNDLE_NAME, type: BUNDLE_TYPE }), true);
  assert.equal(isBundle({ name: "a.pdf", type: BUNDLE_TYPE }), false);
  assert.equal(isBundle({ name: BUNDLE_NAME, type: "application/pdf" }), false);
  assert.equal(isBundle({ name: TEXT_NAME, type: TEXT_TYPE }), false);
});

test("answersChoices refuses a choice answer its field doesn't allow, and checks only choices", async () => {
  const one: Field = { kind: "choice", label: "Size", multi: false, options: ["S", "M", "L"] };
  const several: Field = { ...one, label: "Extras", multi: true };
  const note: Field = { kind: "text", label: "Note" };
  const text = (s: string) => new Blob([s]);
  assert.equal(await answersChoices([one], [text("M")]), true);
  assert.equal(await answersChoices([one], [text("S\nM")]), false);
  assert.equal(await answersChoices([one], [text("XL")]), false);
  assert.equal(await answersChoices([one], [text("")]), false);
  assert.equal(await answersChoices([one], []), false);
  assert.equal(await answersChoices([note, several], [text("anything"), text("S\nL")]), true);
  assert.equal(await answersChoices([note, several], [text("anything"), text("L\nS")]), false);
  assert.equal(await answersChoices([note], [text("S\nS\nS")]), true);
});

test("entriesAnswer takes one entry per field, a text for a text or choice and a safe file for a file", () => {
  const form: Field[] = [
    { kind: "file", label: "File" },
    { kind: "text", label: "Note" },
    { kind: "choice", label: "Size", multi: false, options: ["S", "M"] },
  ];
  const text = { name: TEXT_NAME, type: TEXT_TYPE, size: 2 };
  const file = { name: "a.pdf", type: "application/pdf", size: 3 };
  assert.equal(entriesAnswer(form, [file, text, text]), true);
  assert.equal(entriesAnswer(form, [file, text]), false, "too few");
  assert.equal(entriesAnswer(form, [file, text, text, text]), false, "too many");
  assert.equal(entriesAnswer(form, [text, text, text]), false, "a text for a file");
  assert.equal(entriesAnswer(form, [file, text, file]), false, "a file for a choice");
  assert.equal(
    entriesAnswer(form, [{ ...file, name: "a\u202eb.pdf" }, text, text]),
    false,
    "unsafe name",
  );
});
