import assert from "node:assert/strict";
import { test } from "node:test";
import { formatBytes, parseSize } from "./send-words.ts";

test("formats sizes", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2_100_000_000), "2.1 GB");
  assert.equal(formatBytes(41_000_000), "41 MB");
});

test("parseSize reads a number and a unit of 1000, as formatBytes prints it", () => {
  for (const [text, bytes] of [
    ["1B", 1],
    ["500MB", 500_000_000],
    ["500mb", 500_000_000],
    ["1.5 GB", 1_500_000_000],
    // 8.2 * 1000 ** 2 is 8199999.999999999.
    ["8.2MB", 8_200_000],
    ["0.001kB", 1],
    ["2TB", 2_000_000_000_000],
    [formatBytes(512), 512],
    [formatBytes(2_100_000), 2_100_000],
  ] as const) {
    assert.equal(parseSize(text), bytes, text);
  }
});

test("parseSize refuses anything else", () => {
  for (const text of [
    ...["", " ", "500", "MB", "5K", "5M", "5MiB", "5PB", "1e3MB", "1,5GB", "0x5MB", ".5GB", "1.GB"],
    ...["-1MB", "+1MB", "0B", "0.9B", "9008TB", "Infinity B", "5  MB", " 5MB", "5MB ", "5MB\n"],
  ]) {
    assert.equal(parseSize(text), undefined, JSON.stringify(text));
  }
});
