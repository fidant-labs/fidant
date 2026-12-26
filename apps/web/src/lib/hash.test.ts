import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import { HASH_SLICE_BYTES, hashFile } from "@fidant/transfer/send-file";
import { type HashWorker, hashInWorker, WORKER_START_MS } from "./worker-hasher.ts";

const bytes = new Uint8Array(randomBytes(2 * HASH_SLICE_BYTES + 7));
const file = new File([bytes], "a.bin");
const small = new File([bytes.subarray(0, HASH_SLICE_BYTES)], "b.bin");
const sha256 = (data: Uint8Array) => new Uint8Array(createHash("sha256").update(data).digest());
const { signal } = new AbortController();

type Fake = HashWorker & { posted: number; stopped: boolean };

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

/** hash.ts as a tab that just opened has it: no worker tried yet. */
const newTab = (): Promise<typeof import("./hash.ts")> => import(`./hash.ts?tab=${Math.random()}`);

/** hashOffPage of a page that tried the worker as it opened, and saw it run. */
async function openPage() {
  const { hashOffPage, tryWorker } = await newTab();
  const tried = await realWorker();
  assert.equal(await tryWorker(() => tried), true);
  assert.ok(tried.stopped);
  return hashOffPage;
}

test("a file of several slices is hashed in the worker, whole", async () => {
  const hashOffPage = await openPage();
  const worker = await realWorker();
  assert.deepEqual(await hashOffPage(file, signal, () => worker), sha256(bytes));
  assert.equal(worker.posted, 5, "a start, 3 slices and the digest");
  assert.ok(worker.stopped);
});

test("a file one byte over a slice is hashed in the worker", async () => {
  const hashOffPage = await openPage();
  const worker = await realWorker();
  const over = bytes.subarray(0, HASH_SLICE_BYTES + 1);
  assert.deepEqual(
    await hashOffPage(new File([over], "c.bin"), signal, () => worker),
    sha256(over),
  );
  assert.equal(worker.posted, 4, "a start, 2 slices and the digest");
});

test("a file of one slice starts no worker", async () => {
  const { hashOffPage } = await newTab();
  let opened = 0;
  const digest = await hashOffPage(small, signal, () => {
    opened++;
    const gone = fakeWorker();
    setImmediate(fire, gone, "onerror");
    return gone;
  });
  assert.deepEqual(digest, sha256(bytes.subarray(0, HASH_SLICE_BYTES)));
  assert.equal(opened, 0);
});

test("the page hashes when the worker's file is gone", async () => {
  const hashOffPage = await openPage();
  const gone = fakeWorker();
  setImmediate(fire, gone, "onerror");
  assert.deepEqual(await hashOffPage(file, signal, () => gone), sha256(bytes));
  assert.ok(gone.stopped);
});

test("a hash waits for a worker script that is still on its way, and then uses it", async () => {
  const { hashOffPage, tryWorker } = await newTab();
  const onItsWay = fakeWorker();
  const tried = tryWorker(() => onItsWay);
  const worker = await realWorker();
  let opened = 0;
  const hash = hashOffPage(file, signal, () => {
    opened++;
    return worker;
  });
  await new Promise(setImmediate);
  assert.equal(opened, 0);
  fire(onItsWay, "onmessage");
  assert.equal(await tried, true);
  assert.deepEqual(await hash, sha256(bytes));
  assert.equal(opened, 1);
  assert.equal(worker.posted, 5);
});

test("a page whose worker didn't run doesn't ask for its script again, and hashes itself", async () => {
  const { hashOffPage, tryWorker } = await newTab();
  let opened = 0;
  const open = () => {
    opened++;
    const gone = fakeWorker();
    setImmediate(fire, gone, "onerror");
    return gone;
  };
  assert.equal(await tryWorker(open), false);
  assert.deepEqual(await hashOffPage(file, signal, open), sha256(bytes));
  assert.equal(await tryWorker(open), false);
  assert.equal(opened, 1);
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
  const hashOffPage = await openPage();
  const controller = new AbortController();
  const worker = await realWorker((posted) => {
    if (posted === 2) {
      controller.abort(new Error("other file"));
    }
  });
  await assert.rejects(
    hashOffPage(file, controller.signal, () => worker),
    /other file/,
  );
  assert.equal(worker.posted, 2);
  assert.ok(worker.stopped);
});

test("another choice during a read ends the hash", async () => {
  const hashOffPage = await openPage();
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
    hashOffPage(source, controller.signal, () => worker),
    /other file/,
  );
  assert.ok(worker.stopped);
});

test("the page hashes when the worker fails halfway", async () => {
  const hashOffPage = await openPage();
  const worker = await realWorker((posted) => {
    if (posted === 3) {
      worker.postMessage = () => {};
      setImmediate(fire, worker, "onerror");
    }
  });
  assert.deepEqual(await hashOffPage(file, signal, () => worker), sha256(bytes));
  assert.ok(worker.stopped);
});

test("a file that can't be read ends the worker and fails the hash", async () => {
  const hashOffPage = await openPage();
  const worker = await realWorker();
  const source = {
    name: file.name,
    type: file.type,
    size: file.size,
    slice: () => ({ arrayBuffer: () => Promise.reject(new Error("unreadable")) }),
  };
  await assert.rejects(
    hashOffPage(source, signal, () => worker),
    /unreadable/,
  );
  assert.ok(worker.stopped);
});
