import { type FileSource, HASH_SLICE_BYTES, hashFile } from "@fidant/transfer/send-file";

/**
 * hashFile in a worker, so that a transfer that starts meanwhile has the page's thread to itself.
 * On the page for a file of one slice, and when the worker fails: a page opened before a release may
 * ask for files that are gone.
 */
export async function hashOffPage(
  file: FileSource,
  signal: AbortSignal,
  load = () => import("./worker-hasher.ts"),
): Promise<Uint8Array> {
  if (file.size > HASH_SLICE_BYTES) {
    try {
      return await (await load()).hashInWorker((hasher) => hashFile(file, signal, hasher), signal);
    } catch {}
  }
  return hashFile(file, signal);
}
