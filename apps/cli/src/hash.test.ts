import assert from "node:assert/strict";
import { test } from "node:test";
import type { FileSource } from "@fidant/transfer/send-file";
import { hashFile } from "@fidant/transfer/send-file";
import { hashSource } from "./hash.ts";

const MiB = 1024 * 1024;

function bytes(size: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    out[i] = (i * 31 + (i >> 8)) & 0xff;
  }
  return out;
}

for (const size of [0, 1, 4 * MiB - 1, 4 * MiB + 7, 9 * MiB]) {
  test(`hashSource matches the transfer package's hashFile for ${size} bytes`, async () => {
    const blob = new File([bytes(size)], "f");
    assert.deepEqual(await hashSource(blob), await hashFile(blob));
  });
}

test("hashSource rejects with the signal's reason when aborted before it starts", async () => {
  const abort = new AbortController();
  const reason = new Error("stop");
  abort.abort(reason);
  await assert.rejects(hashSource(new File([bytes(10)], "f"), abort.signal), (e) => e === reason);
});

test("hashSource rejects with the signal's reason at the next chunk and stops reading", async () => {
  const abort = new AbortController();
  const reason = new Error("stop");
  let reads = 0;
  const source: FileSource = {
    name: "f",
    type: "",
    size: 10 * 4 * MiB,
    slice: (start, end) => ({
      arrayBuffer: async () => {
        reads += 1;
        if (reads === 2) {
          abort.abort(reason);
        }
        return new ArrayBuffer(end - start);
      },
    }),
  };
  await assert.rejects(hashSource(source, abort.signal), (e) => e === reason);
  assert.equal(reads, 2);
});
