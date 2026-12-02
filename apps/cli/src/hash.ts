// The file's SHA-256 for the END frame, with Node's own hash. The page hashes
// with the pure-JS one in packages/transfer (sha256.ts), slice by slice so the
// page stays responsive; here node:crypto streams the same bytes much faster.

import { createHash } from "node:crypto";

/** SHA-256 of `blob`. Rejects with `signal.reason` once `signal` aborts. */
export async function hashBlob(blob: Blob, signal?: AbortSignal): Promise<Uint8Array> {
  signal?.throwIfAborted();
  const hash = createHash("sha256");
  const reader = blob.stream().getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) {
        break;
      }
      hash.update(value);
    }
  } finally {
    // Stops reading the file; a no-op once the stream is done.
    await reader.cancel().catch(() => {});
  }
  return new Uint8Array(hash.digest());
}
