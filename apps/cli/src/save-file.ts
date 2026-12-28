// Where `fidant request` saves a received file (0106, "Saving the file"), or a secret (0143).
//
// A file's name comes from the sender's bundle manifest, so it is untrusted: safeName makes it
// a plain file name in the chosen folder. createFileSink claims that name with
// O_CREAT | O_EXCL, so it never replaces a file and never follows a symlink,
// and tries "name (1).ext" up to "name (99).ext" when the name is taken.
// On macOS it then sets the quarantine mark, as a browser does on a download (0136).

import { execFile } from "node:child_process";
import { type BigIntStats, fstatSync, lstatSync, unlinkSync } from "node:fs";
import { type FileHandle, open } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { fit, safeName } from "@fidant/transfer/file-name";
import type { Sink } from "@fidant/transfer/receive-file";

/** The highest "(n)" tried before the save fails. */
const MAX_SUFFIX = 99;

/** Removes each file made here that nobody has kept yet: a crash or an exit while they arrive runs them. */
const unfinished = new Set<() => void>();
process.on("exit", () => {
  for (const remove of unfinished) {
    remove();
  }
});

/**
 * Sets macOS's quarantine mark on an open file, so Gatekeeper checks it when it is first opened.
 * Node can't set an extended attribute, so this runs xattr. Other users can read a program's
 * arguments, so it gets the file's device and inode, never its path, which can hold the sender's name.
 * Rejects where /.vol doesn't reach the file, as on FAT32 and ExFAT.
 */
async function quarantine(handle: FileHandle): Promise<void> {
  const { dev, ino } = await handle.stat({ bigint: true });
  const time = Math.floor(Date.now() / 1000).toString(16);
  await promisify(execFile)(
    "/usr/bin/xattr",
    ["-w", "com.apple.quarantine", `0081;${time};Fidant;`, `/.vol/${dev}/${ino}`],
    { timeout: 5000 },
  );
}

/**
 * Claims a new file for `name` (a file's is the sender's, made safe here) in `dir` and
 * returns the sink that writes it and its path. The file is 0600 and created
 * empty; abort() closes and removes it, and nothing does after close() but discard(), for a run
 * that ends unsaved after the file was complete, or the end of the process before keep(). `mark` has run before
 * the sink is returned, so before the first byte; `unmarked` says that it failed, which never
 * fails the save.
 */
export async function createFileSink(
  dir: string,
  name: string,
  mark: (handle: FileHandle) => Promise<void> = process.platform === "darwin"
    ? quarantine
    : async () => {},
): Promise<{
  sink: Sink;
  path: string;
  discard: () => Promise<void>;
  keep: () => void;
  unmarked: boolean;
}> {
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
    const file = fileSink(handle, path);
    const unmarked = await mark(handle).then(
      () => false,
      () => true,
    );
    return { ...file, path, unmarked };
  }
  throw new Error(`no free file name after (${MAX_SUFFIX})`);
}

function fileSink(
  handle: FileHandle,
  path: string,
): { sink: Sink; discard: () => Promise<void>; keep: () => void } {
  let ours: BigIntStats | undefined;
  // Read anew each time while the file is open: on exFAT and FAT32 the first byte changes its inode.
  const look = () => {
    try {
      ours = fstatSync(handle.fd, { bigint: true });
    } catch {
      // Closed, or its disk is gone: the last look counts.
    }
  };
  /** Unlinks the path while it still is this file, not one that another program has put there. */
  const remove = () => {
    look();
    try {
      const there = lstatSync(path, { bigint: true });
      // ext4 gives a deleted file's inode to the next one made, so the birth time counts too.
      if (
        there.dev === ours?.dev &&
        there.ino === ours.ino &&
        there.birthtimeNs === ours.birthtimeNs
      ) {
        unlinkSync(path);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        // A folder that doesn't let it go now may at the exit.
        return;
      }
    }
    unfinished.delete(remove);
  };
  unfinished.add(remove);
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
      look();
      await handle.close();
      state = "closed";
      return undefined;
    },
    abort() {
      if (state === "closed") {
        return Promise.resolve();
      }
      state = "aborted";
      if (!removed) {
        remove();
        // FileHandle.close waits for a write still under way.
        removed = handle.close().catch(() => {});
      }
      return removed;
    },
  };
  const discard = () => {
    if (state !== "closed") {
      return sink.abort();
    }
    state = "aborted";
    remove();
    return Promise.resolve();
  };
  return { sink, discard, keep: () => unfinished.delete(remove) };
}
