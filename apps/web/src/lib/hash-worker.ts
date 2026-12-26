// Hashes one file's slices off the page's thread (hash.ts). It answers each buffer once it is
// hashed, and a message without one with the digest.

import { Sha256 } from "@fidant/transfer/sha256";

const hash = new Sha256();

globalThis.onmessage = ({ data }: MessageEvent<ArrayBuffer | undefined>) => {
  globalThis.postMessage(data ? void hash.update(new Uint8Array(data)) : hash.digest());
};
