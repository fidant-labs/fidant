// Where `fidant request` saves a received file (0106, "Saving the file").
//
// The name comes from the sender's bundle manifest, so it is untrusted: safeName makes it
// a plain file name in the chosen folder. createFileSink claims that name with
// O_CREAT | O_EXCL, so it never replaces a file and never follows a symlink,
// and tries "name (1).ext" up to "name (99).ext" when the name is taken.

import { type FileHandle, open, unlink } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import type { Sink } from "@fidant/transfer/receive-file";

/** The longest file name most file systems take, in UTF-8 bytes. */
export const MAX_NAME_BYTES = 255;

/** The highest "(n)" tried before the save fails. */
const MAX_SUFFIX = 99;

const FALLBACK = "file";
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/** The sender's name made into a plain file name: no folders, no hidden file, no device name, at most 255 bytes. */
export function safeName(name: string): string {
  // BundleSink's fileProblem (hasForbiddenCharacters) already refuses control characters; replacing them again costs nothing.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it replaces
  let safe = name.replace(/[/\\<>:"|?*\u0000-\u001f\u007f]/g, "_").replace(/^\./, "_");
  safe = stripTrailing(safe);
  if (DEVICE.test(safe.split(".")[0] ?? "")) {
    safe = `_${safe}`;
  }
  safe = stripTrailing(fit(safe, ""));
  return /^_*$/.test(safe) ? FALLBACK : safe;
}

/** `name` with `suffix` before its extension, trimmed to MAX_NAME_BYTES without splitting a character. */
function fit(name: string, suffix: string): string {
  let ext = extname(name);
  if (bytes(ext) + bytes(suffix) >= MAX_NAME_BYTES / 2) {
    ext = ""; // ponytail: an absurd extension is trimmed with the rest
  }
  const room = MAX_NAME_BYTES - bytes(ext) - bytes(suffix);
  let stem = "";
  for (const char of name.slice(0, name.length - ext.length)) {
    if (bytes(stem + char) > room) {
      break;
    }
    stem += char;
  }
  return stem + suffix + ext;
}

function stripTrailing(name: string): string {
  return name.replace(/[. ]+$/, "");
}

function bytes(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/**
 * Claims a new file for `name` (the sender's, made safe here) in `dir` and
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
