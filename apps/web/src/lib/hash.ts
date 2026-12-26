import { type FileSource, HASH_SLICE_BYTES, hashFile } from "@fidant/transfer/send-file";
import { type HashWorker, hashInWorker } from "./worker-hasher.ts";

let tried: Promise<boolean> | undefined;

/**
 * Whether the hash worker runs, tried once per tab. The send page and a request link's page call it
 * as they open, which leaves the worker's script in the browser's cache, so that no later request
 * shows that a large file was added (0205). After a failure, trying again would show it.
 */
export function tryWorker(open?: () => HashWorker): Promise<boolean> {
  tried ??= hashInWorker(async () => new Uint8Array(), new AbortController().signal, open).then(
    () => true,
    () => false,
  );
  return tried;
}

/**
 * hashFile in a worker, so that a transfer that starts meanwhile has the page's thread to itself.
 * On the page for a file of one slice, and when the worker fails.
 */
export async function hashOffPage(
  file: FileSource,
  signal: AbortSignal,
  open?: () => HashWorker,
): Promise<Uint8Array> {
  if (file.size > HASH_SLICE_BYTES && (await tryWorker(open))) {
    try {
      return await hashInWorker((hasher) => hashFile(file, signal, hasher), signal, open);
    } catch {}
  }
  return hashFile(file, signal);
}
