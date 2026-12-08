// The file `fidant send` sends, read where it lies through one open handle.
// Not through openAsBlob: on Node 26.10 its size is the real size modulo 2^32,
// so a file over 4 GiB went out with a wrong size (FID-773).
//
// Before each read it checks the path again: a file that went away, or whose
// size, modification time or inode differs from when it was opened, rejects every
// later read, which sender.ts takes as a lost file (0101).

import { open, stat } from "node:fs/promises";
import { basename } from "node:path";
import type { FileSource } from "@fidant/transfer/send-file";
import { fileType } from "./file-type.ts";

export type PathSource = FileSource & { close(): Promise<void> };

export async function openPathSource(path: string): Promise<PathSource> {
  const handle = await open(path);
  let first: Awaited<ReturnType<typeof handle.stat>>;
  try {
    first = await handle.stat({ bigint: true });
  } catch (error) {
    await handle.close().catch(() => {});
    throw error;
  }
  const size = Number(first.size);
  const changed = new Error("the file changed or went away");
  let lost = false;
  const read = async (start: number, end: number): Promise<ArrayBuffer> => {
    const now = await stat(path, { bigint: true }).catch(() => undefined);
    if (
      lost ||
      !now ||
      now.size !== first.size ||
      now.mtimeNs !== first.mtimeNs ||
      now.ino !== first.ino ||
      now.dev !== first.dev
    ) {
      lost = true;
      throw changed;
    }
    const out = new Uint8Array(end - start);
    let filled = 0;
    while (filled < out.length) {
      const { bytesRead } = await handle.read(out, filled, out.length - filled, start + filled);
      if (bytesRead === 0) {
        lost = true;
        throw changed; // Shorter than when it was opened.
      }
      filled += bytesRead;
    }
    return out.buffer;
  };
  const name = basename(path);
  return {
    name,
    // As a browser's File.type: guessed from the extension, "" when unknown.
    type: fileType(name),
    size,
    slice: (start, end) => ({ arrayBuffer: () => read(start, end) }),
    close: () => handle.close().catch(() => {}),
  };
}
