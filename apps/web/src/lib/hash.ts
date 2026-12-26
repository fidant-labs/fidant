import {
  type FileHasher,
  type FileSource,
  HASH_SLICE_BYTES,
  hashFile,
} from "@fidant/transfer/send-file";

/**
 * hashFile in a worker, so that a transfer that starts meanwhile has the page's thread to itself.
 * On the page for a file of one slice, and when the worker doesn't start: a page opened before a
 * release may ask for files that are gone.
 */
export async function hashOffPage(
  file: FileSource,
  signal: AbortSignal,
  load = () => import("./worker-hasher.ts"),
): Promise<Uint8Array> {
  let hasher: FileHasher | undefined;
  if (file.size > HASH_SLICE_BYTES) {
    try {
      hasher = await (await load()).workerHasher(signal);
    } catch {}
  }
  return hashFile(file, signal, hasher);
}
