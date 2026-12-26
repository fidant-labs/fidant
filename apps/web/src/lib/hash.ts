import { type FileSource, HASH_SLICE_BYTES, hashFile } from "@fidant/transfer/send-file";

type HashInWorker = typeof import("./worker-hasher.ts").hashInWorker;

/** The longest a hash waits for the scripts, counted from its start. */
export const HASHER_WAIT_MS: number = 5_000;

let fetched: Promise<HashInWorker | undefined> | undefined;

/**
 * Fetches the hashing scripts, once per tab. The send page and a request link's page call it as they
 * open, so that no later request shows that a large file was added (0205). Undefined when the
 * worker doesn't run: asking again then would show it.
 */
export function fetchHasher(
  load: () => Promise<{ hashInWorker: HashInWorker }> = () => import("./worker-hasher.ts"),
): Promise<HashInWorker | undefined> {
  fetched ??= load()
    .then(async ({ hashInWorker }) => {
      await hashInWorker(async () => new Uint8Array(), new AbortController().signal);
      return hashInWorker;
    })
    .catch(() => undefined);
  return fetched;
}

/**
 * hashFile in a worker, so that a transfer that starts meanwhile has the page's thread to itself.
 * On the page for a file of one slice, and when the worker fails or isn't here in time.
 */
export async function hashOffPage(
  file: FileSource,
  signal: AbortSignal,
  hasher: Promise<HashInWorker | undefined> = fetchHasher(),
): Promise<Uint8Array> {
  if (file.size > HASH_SLICE_BYTES) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>((resolve) => {
      timer = setTimeout(resolve, HASHER_WAIT_MS, undefined);
    });
    const hashInWorker = await Promise.race([hasher, late]);
    clearTimeout(timer);
    if (hashInWorker) {
      try {
        return await hashInWorker((slices) => hashFile(file, signal, slices), signal);
      } catch {}
    }
  }
  return hashFile(file, signal);
}
