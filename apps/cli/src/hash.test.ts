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

test("hashBlob rejects with the signal's reason at the next chunk and cancels the stream", async () => {
  const abort = new AbortController();
  const reason = new Error("stop");
  let pulls = 0;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls += 1;
      if (pulls === 2) {
        abort.abort(reason);
      }
      controller.enqueue(bytes(10));
    },
    cancel() {
      cancelled = true;
    },
  });
  const blob = { stream: () => stream } as unknown as Blob;
  await assert.rejects(hashBlob(blob, abort.signal), (e) => e === reason);
  assert.ok(cancelled);
});
