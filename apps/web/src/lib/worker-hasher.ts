import type { FileHasher } from "@fidant/transfer/send-file";

export type HashWorker = Pick<Worker, "onmessage" | "onerror" | "postMessage" | "terminate">;

export const WORKER_START_MS: number = 5_000;

const openWorker = (): HashWorker =>
  new Worker(new URL("./hash-worker.ts", import.meta.url), { type: "module" });

/**
 * Runs `hash` with a hasher in hash-worker.ts. Rejects when the worker doesn't run within
 * WORKER_START_MS or fails later. However it ends, the worker ends too. `hash` is passed in because
 * importing hashFile here would split it from the page's script, which then grows.
 */
export async function hashInWorker(
  hash: (hasher: FileHasher) => Promise<Uint8Array>,
  signal: AbortSignal,
  open = openWorker,
): Promise<Uint8Array> {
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
    clearTimeout(timer);
    return await hash({
      update: ({ buffer }) => ask(buffer),
      digest: () => ask(),
    });
  } finally {
    clearTimeout(timer);
    end();
  }
}
