// Where `fidant request` saves a received file (0106, "Saving the file"), or a secret (0143).
//
// A file's name comes from the sender's bundle manifest, so it is untrusted: safeName makes it
// a plain file name in the chosen folder. createFileSink claims that name with
// O_CREAT | O_EXCL, so it never replaces a file and never follows a symlink,
// and tries "name (1).ext" up to "name (99).ext" when the name is taken.

import { type FileHandle, open, unlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fit, safeName } from "@fidant/transfer/file-name";
import type { Sink } from "@fidant/transfer/receive-file";

/** The highest "(n)" tried before the save fails. */
const MAX_SUFFIX = 99;

/**
 * Claims a new file for `name` (a file's is the sender's, made safe here) in `dir` and
 * returns the sink that writes it and its path. The file is 0600 and created
 * empty; abort() closes and removes it, close() keeps it. discard() removes it even
 * after close(), for a run that ends unsaved after the file was complete.
 */
export async function createFileSink(
  dir: string,
  name: string,
): Promise<{ sink: Sink; path: string; discard: () => Promise<void> }> {
  const folder = resolve(dir);
  const safe = safeName(name);
  for (let n = 0; n <= MAX_SUFFIX; n++) {
    const candidate = n === 0 ? safe : fit(safe, ` (${n})`);
    const path = join(folder, candidate);
    if (basename(candidate) !== candidate || dirname(path) !== folder) {
      throw new Error("unsafe file name");
    }
    let handle: FileHandle;
    try {
      handle = await open(path, "wx", 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        continue;
      }
      throw error;
    }
    return { ...fileSink(handle, path), path };
  }
  throw new Error(`no free file name after (${MAX_SUFFIX})`);
}

function fileSink(handle: FileHandle, path: string): { sink: Sink; discard: () => Promise<void> } {
  let state: "open" | "closed" | "aborted" = "open";
  // A second abort waits for the first one's removal, so whoever awaits it knows the file is gone.
  let removed: Promise<void> | undefined;
  const sink: Sink = {
    async write(chunk) {
      if (state !== "open") {
        throw new Error("sink is closed");
      }
      for (let at = 0; at < chunk.length; ) {
        at += (await handle.write(chunk, at, chunk.length - at)).bytesWritten;
      }
    },
    async close() {
      if (state !== "open") {
        throw new Error("sink is closed");
      }
      await handle.close();
      state = "closed";
      return undefined;
    },
    abort() {
      if (state === "closed") {
        return Promise.resolve();
      }
      state = "aborted";
      // FileHandle.close waits for a write still under way.
      removed ??= handle
        .close()
        .catch(() => {})
        .then(() => unlink(path))
        .catch(() => {});
      return removed;
    },
  };
  const discard = () => {
    if (state !== "closed") {
      return sink.abort();
    }
    state = "aborted";
    removed ??= unlink(path).catch(() => {});
    return removed;
  };
  return { sink, discard };
}
