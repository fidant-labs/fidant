import assert from "node:assert/strict";
import { test } from "node:test";
import { hashFile } from "@fidant/transfer/send-file";
import { hashBlob } from "./hash.ts";

const MiB = 1024 * 1024;

function bytes(size: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    out[i] = (i * 31 + (i >> 8)) & 0xff;
  }
  return out;
}

for (const size of [0, 1, 4 * MiB - 1, 4 * MiB + 7]) {
  test(`hashBlob matches the transfer package's hashFile for ${size} bytes`, async () => {
    const blob = new Blob([bytes(size)]);
    assert.deepEqual(await hashBlob(blob), await hashFile(blob));
  });
}

test("hashBlob rejects with the signal's reason when aborted before it starts", async () => {
  const abort = new AbortController();
  const reason = new Error("stop");
  abort.abort(reason);
  await assert.rejects(hashBlob(new Blob([bytes(10)]), abort.signal), (e) => e === reason);
});

test("hashBlob rejects with the signal's reason when aborted while it reads", async () => {
  const abort = new AbortController();
  const reason = new Error("stop");
  const hashing = hashBlob(new Blob([bytes(8 * MiB)]), abort.signal);
  abort.abort(reason);
  await assert.rejects(hashing, (e) => e === reason);
});
