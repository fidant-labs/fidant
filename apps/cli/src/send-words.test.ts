import assert from "node:assert/strict";
import { test } from "node:test";
import { formatBytes } from "./send-words.ts";

test("formats sizes", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2_100_000_000), "2.1 GB");
  assert.equal(formatBytes(41_000_000), "41 MB");
});
