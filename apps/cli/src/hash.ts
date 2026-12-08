// The file's SHA-256 for the END frame, with Node's own hash. The page hashes
// with the pure-JS one in packages/transfer (sha256.ts), slice by slice so the
// page stays responsive; here node:crypto hashes the same bytes much faster.

import { createHash } from "node:crypto";
import type { FileSource } from "@fidant/transfer/send-file";

const CHUNK = 4 * 1024 * 1024;

/**
 * SHA-256 of `source`, read through its slices. Rejects with `signal.reason` at the next chunk
 * after `signal` aborts, and stops reading the file.
 */
export async function hashSource(source: FileSource, signal?: AbortSignal): Promise<Uint8Array> {
  signal?.throwIfAborted();
  const hash = createHash("sha256");
  for (let at = 0; at < source.size; at += CHUNK) {
    const chunk = await source.slice(at, Math.min(at + CHUNK, source.size)).arrayBuffer();
    signal?.throwIfAborted();
    hash.update(new Uint8Array(chunk));
  }
  return new Uint8Array(hash.digest());
}
