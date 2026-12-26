import type { FileHasher } from "@fidant/transfer/send-file";

export type HashWorker = Pick<Worker, "onmessage" | "onerror" | "postMessage" | "terminate">;

export const WORKER_START_MS: number = 5_000;

const openWorker = (): HashWorker =>
  new Worker(new URL("./hash-worker.ts", import.meta.url), { type: "module" });

/**
 * Hashes one file in hash-worker.ts. Resolves once the worker runs, and rejects when it doesn't
 * within WORKER_START_MS. The digest, a failure or `signal` ends the worker.
 */
export async function workerHasher(signal: AbortSignal, open = openWorker): Promise<FileHasher> {
  signal.throwIfAborted();
  const worker = open();
  let fail = (_reason: unknown) => {};
  const ended = new Promise<never>((_, reject) => {
    fail = reject;
  });
  ended.catch(() => {});
  const end = (reason?: unknown) => {
    signal.removeEventListener("abort", onAbort);
    worker.terminate();
    fail(reason);
  };
  const onAbort = () => end(signal.reason);
  signal.addEventListener("abort", onAbort);
  worker.onerror = () => end(new Error("the hash worker failed"));
  const ask = (buffer?: ArrayBuffer) =>
    Promise.race([
      ended,
      new Promise<Uint8Array>((resolve) => {
        worker.onmessage = ({ data }) => resolve(data);
        worker.postMessage(buffer, buffer ? [buffer] : []);
      }),
    ]);
  const timer = setTimeout(end, WORKER_START_MS, new Error("the hash worker didn't start"));
  try {
    await ask(new ArrayBuffer(0));
  } finally {
    clearTimeout(timer);
  }
  return {
    update: ({ buffer }) => ask(buffer),
    async digest() {
      const digest = await ask();
      end();
      return digest;
    },
  };
}
