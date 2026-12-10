import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatHandoffContentRange,
  formatHandoffRange,
  HANDOFF_MAX_RANGE,
  HANDOFF_TOKEN_BYTES,
  HANDOFF_TOKEN_PATTERN,
  handoffUrl,
  parseHandoffContentRange,
  parseHandoffFragment,
  parseHandoffRange,
} from "./handoff.ts";

const TOKEN = `${"a".repeat(42)}_`;

test("a token of HANDOFF_TOKEN_BYTES bytes matches the pattern", () => {
  const bytes = new Uint8Array(HANDOFF_TOKEN_BYTES).fill(0xff);
  assert.match(Buffer.from(bytes).toString("base64url"), HANDOFF_TOKEN_PATTERN);
  assert.match(TOKEN, HANDOFF_TOKEN_PATTERN);
  for (const token of [
    "",
    TOKEN.slice(1),
    `${TOKEN}a`,
    `${TOKEN.slice(1)}=`,
    `${TOKEN.slice(1)}+`,
  ]) {
    assert.doesNotMatch(token, HANDOFF_TOKEN_PATTERN, token);
  }
});

test("the address puts the port and token in the fragment only", () => {
  assert.equal(
    handoffUrl("https://fidant.se", 4321, "t"),
    "https://fidant.se/send/file#local=4321.t",
  );
});

test("reads the port and token from the fragment", () => {
  assert.deepEqual(parseHandoffFragment(`#local=4321.${TOKEN}`), { port: 4321, token: TOKEN });
  assert.deepEqual(parseHandoffFragment(new URL(handoffUrl("https://x.test", 65535, TOKEN)).hash), {
    port: 65535,
    token: TOKEN,
  });
});

test("ignores any other fragment", () => {
  for (const hash of [
    "",
    "#",
    `#local=0.${TOKEN}`,
    `#local=01.${TOKEN}`,
    `#local=65536.${TOKEN}`,
    `#local=4321.${TOKEN}x`,
    `#local=4321.${TOKEN.slice(1)}`,
    `#local=4321.${TOKEN}&x=1`,
    `#other=4321.${TOKEN}`,
  ]) {
    assert.equal(parseHandoffFragment(hash), undefined, hash);
  }
});

const MAX = Number.MAX_SAFE_INTEGER;

test("formats a range and its answer", () => {
  assert.equal(formatHandoffRange(0, 0), "bytes=0-0");
  assert.equal(formatHandoffRange(5, 49_156), "bytes=5-49156");
  assert.equal(formatHandoffContentRange(5, 9, 10), "bytes 5-9/10");
  assert.equal(formatHandoffContentRange(0, MAX - 1, MAX), `bytes 0-${MAX - 1}/${MAX}`);
});

test("refuses to format what isn't a range of the file", () => {
  for (const [start, end] of [
    [-1, 0],
    [2, 1],
    [0.5, 1],
    [0, Number.NaN],
    [0, MAX + 1],
    [0, Number.POSITIVE_INFINITY],
  ] as const) {
    assert.throws(() => formatHandoffRange(start, end), RangeError, `${start}-${end}`);
    assert.throws(() => formatHandoffContentRange(start, end, MAX), RangeError, `${start}-${end}`);
  }
  assert.throws(() => formatHandoffContentRange(0, 10, 10), RangeError);
  assert.throws(() => formatHandoffContentRange(0, 1, 1.5), RangeError);
});

test("reads back every range it formats", () => {
  const size = 3 * HANDOFF_MAX_RANGE + 7;
  for (const [start, end] of [
    [0, 0],
    [0, HANDOFF_MAX_RANGE - 1],
    [HANDOFF_MAX_RANGE, 2 * HANDOFF_MAX_RANGE - 1],
    [size - 1, size - 1],
    [size - HANDOFF_MAX_RANGE, size - 1],
  ] as const) {
    assert.deepEqual(parseHandoffRange(formatHandoffRange(start, end), size), { start, end });
    assert.deepEqual(parseHandoffContentRange(formatHandoffContentRange(start, end, size)), {
      start,
      end,
      size,
    });
  }
  assert.deepEqual(parseHandoffRange(`bytes=${MAX - 1}-${MAX - 1}`, MAX), {
    start: MAX - 1,
    end: MAX - 1,
  });
});

test("the cap is 4 MiB, the largest slice the send code reads", () => {
  assert.equal(HANDOFF_MAX_RANGE, 4 * 1024 * 1024);
});

test("refuses a range over the cap or outside the file", () => {
  const size = 10 * HANDOFF_MAX_RANGE;
  for (const header of [
    formatHandoffRange(0, HANDOFF_MAX_RANGE),
    formatHandoffRange(1, HANDOFF_MAX_RANGE + 1),
    formatHandoffRange(0, size - 1),
    formatHandoffRange(size, size),
    formatHandoffRange(size - 1, size),
    "bytes=5-4",
  ]) {
    assert.equal(parseHandoffRange(header, size), null, header);
  }
  assert.equal(parseHandoffRange("bytes=0-0", 0), null);
  assert.equal(parseHandoffRange("bytes=0-0", Number.NaN), null);
  assert.equal(parseHandoffRange("bytes=0-0", 1.5), null);
  assert.equal(parseHandoffRange("bytes=0-0", MAX + 2), null);
});

test("refuses anything but exactly one bytes=a-b range", () => {
  for (const header of [
    null,
    undefined,
    "",
    "bytes=",
    "bytes=-",
    "bytes=-5",
    "bytes=5-",
    "bytes=0-1,2-3",
    "bytes=0-1, 2-3",
    "bytes= 0-1",
    "bytes=0 -1",
    "bytes=0- 1",
    " bytes=0-1",
    "bytes=0-1 ",
    "bytes=0-1\n",
    "bytes=0-1\t",
    "bytes =0-1",
    "Bytes=0-1",
    "BYTES=0-1",
    "items=0-1",
    "bytes:0-1",
    "bytes=+0-1",
    "bytes=0-+1",
    "bytes=-0-1",
    "bytes=00-1",
    "bytes=0-01",
    "bytes=0x0-0x1",
    "bytes=0.0-1",
    "bytes=0-1e0",
    "bytes=1e0-2",
    "bytes=0_0-1",
    "bytes=０-１",
    "bytes=٠-١",
    "bytes=0-1-2",
    "bytes=0--1",
    `bytes=0-${MAX + 1}`,
    `bytes=${MAX + 1}-${MAX + 1}`,
    "bytes=0-99999999999999999",
    "bytes 0-1/2",
  ]) {
    assert.equal(parseHandoffRange(header, 2 * MAX), null, JSON.stringify(header));
    assert.equal(parseHandoffRange(header, 100), null, JSON.stringify(header));
  }
});

test("refuses anything but exactly one bytes a-b/size answer", () => {
  for (const header of [
    null,
    undefined,
    "",
    "bytes 0-1/*",
    "bytes */10",
    "bytes 0-1",
    "bytes=0-1/10",
    "bytes  0-1/10",
    " bytes 0-1/10",
    "bytes 0-1/10 ",
    "bytes 0-1/10\r\n",
    "Bytes 0-1/10",
    "bytes 0 - 1/10",
    "bytes 0-1 /10",
    "bytes +0-1/10",
    "bytes 0-1/+10",
    "bytes 00-1/10",
    "bytes 0-1/010",
    "bytes 0-1,2-3/10",
    "bytes 2-1/10",
    "bytes 0-10/10",
    "bytes 0-0/0",
    `bytes 0-1/${MAX + 1}`,
    `bytes 0-${MAX + 1}/${MAX + 2}`,
    "bytes 0-1/1e1",
  ]) {
    assert.equal(parseHandoffContentRange(header), null, JSON.stringify(header));
  }
});
