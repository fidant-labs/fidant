import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import { type FileHasher, HASH_SLICE_BYTES, hashFile } from "@fidant/transfer/send-file";
import { hashOffPage } from "./hash.ts";
import { type HashWorker, hashInWorker, WORKER_START_MS } from "./worker-hasher.ts";

const bytes = new Uint8Array(randomBytes(2 * HASH_SLICE_BYTES + 7));
const file = new File([bytes], "a.bin");
const small = new File([bytes.subarray(0, HASH_SLICE_BYTES)], "b.bin");
const sha256 = (data: Uint8Array) => new Uint8Array(createHash("sha256").update(data).digest());
const { signal } = new AbortController();

type Fake = HashWorker & { posted: number; stopped: boolean };

/** Loads worker-hasher.ts with `worker` in place of the browser's. */
const loads = (open: () => HashWorker) => async () => ({
  WORKER_START_MS,
  hashInWorker: (hash: (hasher: FileHasher) => Promise<Uint8Array>, stop: AbortSignal) =>
    hashInWorker(hash, stop, open),
});

function fakeWorker(): Fake {
  const worker: Fake = {
    onmessage: null,
    onerror: null,
    posted: 0,
    stopped: false,
    postMessage: () => {
      worker.posted++;
    },
    terminate: () => {
      worker.stopped = true;
    },
  };
  return worker;
}

const fire = (worker: Fake, name: "onmessage" | "onerror", data?: unknown) =>
  (worker[name] as ((event: { data: unknown }) => void) | null)?.({ data });

/** Runs hash-worker.ts itself, with this process's globals as the worker's. `on(n)` runs at the nth message. */
async function realWorker(on = (_posted: number) => {}) {
  const worker = fakeWorker();
  const scope = globalThis as unknown as Record<string, (message: unknown) => void>;
  scope.postMessage = (data) => setImmediate(fire, worker, "onmessage", data);
  await import(`./hash-worker.ts?${Math.random()}`);
  const take = scope.onmessage as (message: unknown) => void;
  worker.postMessage = (data: unknown, transfer: unknown) => {
    const moved = structuredClone(data, { transfer: transfer as ArrayBuffer[] });
    on(++worker.posted);
    setImmediate(() => worker.stopped || take({ data: moved }));
  };
  return worker;
}

test("a file of several slices is hashed in the worker, whole", async () => {
  const worker = await realWorker();
  assert.deepEqual(
    await hashOffPage(
      file,
      signal,
      loads(() => worker),
    ),
    sha256(bytes),
  );
  assert.equal(worker.posted, 5, "a start, 3 slices and the digest");
  assert.ok(worker.stopped);
});

test("a file of one slice loads no worker", async () => {
  const digest = await hashOffPage(small, signal, () => assert.fail("no worker"));
  assert.deepEqual(digest, sha256(bytes.subarray(0, HASH_SLICE_BYTES)));
});

test("the page hashes when the worker's files are gone", async () => {
  const gone = fakeWorker();
  setImmediate(fire, gone, "onerror");
  assert.deepEqual(
    await hashOffPage(
      file,
      signal,
      loads(() => gone),
    ),
    sha256(bytes),
  );
  assert.ok(gone.stopped);
  const lost = () => Promise.reject(new TypeError("Failed to fetch"));
  assert.deepEqual(await hashOffPage(file, signal, lost), sha256(bytes));
});

test("a worker that doesn't start in time is ended and refused", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const silent = fakeWorker();
  const starting = hashInWorker(
    (hasher) => hashFile(file, signal, hasher),
    signal,
    () => silent,
  );
  t.mock.timers.tick(WORKER_START_MS - 1);
  assert.ok(!silent.stopped);
  t.mock.timers.tick(1);
  await assert.rejects(starting, /didn't start/);
  assert.ok(silent.stopped);
});

test("another choice ends the worker and the hash", async () => {
  const controller = new AbortController();
  const worker = await realWorker((posted) => {
    if (posted === 2) {
      controller.abort(new Error("other file"));
    }
  });
  await assert.rejects(
    hashOffPage(
      file,
      controller.signal,
      loads(() => worker),
    ),
    /other file/,
  );
  assert.equal(worker.posted, 2);
  assert.ok(worker.stopped);
});

test("another choice during a read ends the hash", async () => {
  const controller = new AbortController();
  const worker = await realWorker();
  const source = {
    name: file.name,
    type: file.type,
    size: file.size,
    slice: (start: number, end: number) => ({
      async arrayBuffer() {
        controller.abort(new Error("other file"));
        return file.slice(start, end).arrayBuffer();
      },
    }),
  };
  await assert.rejects(
    hashOffPage(
      source,
      controller.signal,
      loads(() => worker),
    ),
    /other file/,
  );
  assert.ok(worker.stopped);
});

test("the page hashes when the worker fails halfway", async () => {
  const worker = await realWorker((posted) => {
    if (posted === 3) {
      worker.postMessage = () => {};
      setImmediate(fire, worker, "onerror");
    }
  });
  assert.deepEqual(
    await hashOffPage(
      file,
      signal,
      loads(() => worker),
    ),
    sha256(bytes),
  );
  assert.ok(worker.stopped);
});

test("a file that can't be read ends the worker and fails the hash", async () => {
  const worker = await realWorker();
  const source = {
    name: file.name,
    type: file.type,
    size: file.size,
    slice: () => ({ arrayBuffer: () => Promise.reject(new Error("unreadable")) }),
  };
  await assert.rejects(
    hashOffPage(
      source,
      signal,
      loads(() => worker),
    ),
    /unreadable/,
  );
  assert.ok(worker.stopped);
});
