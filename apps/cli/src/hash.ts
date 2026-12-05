// The file's SHA-256 for the END frame, with Node's own hash. The page hashes
// with the pure-JS one in packages/transfer (sha256.ts), slice by slice so the
// page stays responsive; here node:crypto streams the same bytes much faster.

import { createHash } from "node:crypto";

/**
 * SHA-256 of `blob`. Rejects with `signal.reason` at the next chunk after `signal` aborts, and
 * stops reading the file.
 */
export async function hashBlob(blob: Blob, signal?: AbortSignal): Promise<Uint8Array> {
  signal?.throwIfAborted();
  const hash = createHash("sha256");
  // A throw inside the loop cancels the stream, so the file stops being read.
  for await (const chunk of blob.stream()) {
    signal?.throwIfAborted();
    hash.update(chunk);
  }
  signal?.throwIfAborted();
  return new Uint8Array(hash.digest());
}
