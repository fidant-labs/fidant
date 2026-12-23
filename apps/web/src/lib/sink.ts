// Where a received file goes while it arrives.
//
// - FileSystemSink: where the browser has showSaveFilePicker (Chromium), the
//   user picks the destination when they click Download and the file streams
//   straight to disk. A transfer that loses its connection keeps the writable
//   open for the next attempt (see @fidant/transfer/receive-file). On any other failure, or
//   when that kept part is discarded, the writable is aborted and the file the
//   picker created (empty at that point) is removed where the browser can.
// - BlobSink: everywhere else. Chunks are collected in memory and folded into
//   one Blob as they arrive; the page starts its download at the end.
//
// - createFolderSinks: where the browser has showDirectoryPicker (Chromium), a
//   transfer of several files saves each into one folder the user picks, under
//   a new name ("name (1).ext" when taken), never replacing a file.
//
// No Preact here, so tests can run it in Node.

import { fit, safeName } from "@fidant/transfer/file-name";
import type { Sink } from "@fidant/transfer/receive-file";

/** Parts are folded into the Blob every this many bytes, so the part list stays short. */
export const BLOB_FOLD_BYTES = 16 * 1024 * 1024;

/**
 * Above this size, a browser without a save picker is warned that the file is
 * held in memory until it is saved. FID-7 measured about 1.1 GiB of extra
 * memory per GiB in Chromium and WebKit, and 2.4 GiB in Firefox.
 */
// ponytail: warn, not refuse; an OPFS sink would remove the limit.
export const BLOB_WARN_BYTES = 256 * 1024 * 1024;

/**
 * The received Blob always gets this type, whatever type the sender claims. A
 * blob: URL has this page's origin, so a text/html Blob opened in a tab could
 * run script here.
 */
export const BLOB_TYPE = "application/octet-stream";

export class BlobSink {
  private blob = new Blob([], { type: BLOB_TYPE });
  private parts: BlobPart[] = [];
  private pending = 0;
  private finished = false;
  private readonly foldBytes: number;

  constructor(foldBytes: number = BLOB_FOLD_BYTES) {
    this.foldBytes = foldBytes;
  }

  async write(chunk: Uint8Array): Promise<void> {
    if (this.finished) {
      throw new Error("sink is closed");
    }
    this.parts.push(chunk as Uint8Array<ArrayBuffer>);
    this.pending += chunk.length;
    if (this.pending >= this.foldBytes) {
      this.fold();
    }
  }

  async close(): Promise<Blob> {
    if (this.finished) {
      throw new Error("sink is closed");
    }
    this.fold();
    this.finished = true;
    return this.blob;
  }

  async abort(): Promise<void> {
    this.finished = true;
    this.parts = [];
    this.pending = 0;
    this.blob = new Blob([], { type: BLOB_TYPE });
  }

  private fold(): void {
    if (this.parts.length === 0) {
      return;
    }
    this.blob = new Blob([this.blob, ...this.parts], { type: BLOB_TYPE });
    this.parts = [];
    this.pending = 0;
  }
}

// Minimal local types for the File System Access API, which TypeScript's DOM
// library does not fully describe.
export type SaveWritable = {
  write(data: Uint8Array<ArrayBuffer>): Promise<void>;
  close(): Promise<void>;
  abort(reason?: unknown): Promise<void>;
};
export type SaveFileHandle = {
  /** The file's name on disk, which the user may have typed in the save dialog. */
  readonly name: string;
  createWritable(): Promise<SaveWritable>;
  /** Chromium 110+. The picker creates (or empties) the file before any write, so abort removes it. */
  remove?(): Promise<void>;
};
export type ShowSaveFilePicker = (options?: { suggestedName?: string }) => Promise<SaveFileHandle>;

export class FileSystemSink {
  private readonly writable: SaveWritable;
  private readonly handle: SaveFileHandle | undefined;
  private state: "open" | "closed" | "aborted" = "open";

  constructor(writable: SaveWritable, handle?: SaveFileHandle) {
    this.writable = writable;
    this.handle = handle;
  }

  get name(): string | undefined {
    return this.handle?.name;
  }

  async write(chunk: Uint8Array): Promise<void> {
    if (this.state !== "open") {
      throw new Error("sink is closed");
    }
    await this.writable.write(chunk as Uint8Array<ArrayBuffer>);
  }

  async close(): Promise<undefined> {
    if (this.state !== "open") {
      throw new Error("sink is closed");
    }
    // "closed" only once it is: a close that fails, as on a full disk, leaves abort() to remove the file.
    await this.writable.close();
    this.state = "closed";
    return undefined;
  }

  async abort(): Promise<void> {
    if (this.state !== "open") {
      return;
    }
    this.state = "aborted";
    try {
      await this.writable.abort();
    } catch {}
    await this.remove();
  }

  async discard(): Promise<void> {
    if (this.state !== "closed") {
      return this.abort();
    }
    this.state = "aborted";
    await this.remove();
  }

  private async remove(): Promise<void> {
    try {
      await this.handle?.remove?.();
    } catch {}
  }
}

function savePicker(): ShowSaveFilePicker | undefined {
  const picker = (globalThis as { showSaveFilePicker?: ShowSaveFilePicker }).showSaveFilePicker;
  return typeof picker === "function" ? picker : undefined;
}

/** True if the file will be saved through the browser's save dialog. */
export function canPickSaveFile(): boolean {
  return savePicker() !== undefined;
}

/**
 * Makes the sink for an accepted file. Call it first thing in the Download click
 * handler: the save dialog may only open during a user gesture, so the picker
 * is called synchronously, before this returns. Rejects with an AbortError
 * DOMException if the user cancels the dialog (see isPickerCancel).
 */
export function createSink(suggestedName: string): Promise<Sink> {
  const picker = savePicker();
  if (!picker) {
    return Promise.resolve(new BlobSink());
  }
  let handle: Promise<SaveFileHandle>;
  try {
    handle = picker.call(globalThis, { suggestedName });
  } catch (error) {
    return Promise.reject(error);
  }
  return handle.then(async (h) => new FileSystemSink(await h.createWritable(), h));
}

/**
 * The name `sink` saves the file under, when it isn't the sender's `name`. Undefined for a file in
 * memory too: the browser names its download, and the page can't know how.
 */
export function savedAs(sink: Sink, name: string): string | undefined {
  const saved = sink instanceof FileSystemSink ? sink.name : undefined;
  return saved?.normalize() === name.normalize() ? undefined : saved;
}

/** True if `error` means the user closed the save dialog without choosing. */
export function isPickerCancel(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/**
 * True if `error` means the save dialog may not open now: the click's activation has lapsed, as
 * after Receive when a bundle's manifest arrives late (decision 0111 point 1). Another click opens it.
 */
export function isPickerLapsed(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "SecurityError" || error.name === "NotAllowedError")
  );
}

export type FolderHandle = {
  getFileHandle(name: string, options?: { create?: boolean }): Promise<SaveFileHandle>;
};
export type ShowDirectoryPicker = (options?: { mode?: "readwrite" }) => Promise<FolderHandle>;

/** The highest "(n)" tried before the save fails, as in the CLI's save-file.ts. */
const MAX_SUFFIX = 99;

function folderPicker(): ShowDirectoryPicker | undefined {
  const picker = (globalThis as { showDirectoryPicker?: ShowDirectoryPicker }).showDirectoryPicker;
  return typeof picker === "function" ? picker : undefined;
}

/** True if several received files can be saved into a folder the user picks. */
export function canPickFolder(): boolean {
  return folderPicker() !== undefined;
}

/**
 * Where a transfer's `files` files go, in this browser: into a folder, through the save dialog, or
 * to memory, as all of it does when the page takes it `unasked` (decisions 0111, 0121 and 0174).
 */
export function filesGoTo(files: number, unasked: boolean): "folder" | "dialog" | "memory" {
  if (unasked || files === 0) {
    return "memory";
  }
  if (files === 1) {
    return canPickSaveFile() ? "dialog" : "memory";
  }
  return canPickFolder() ? "folder" : "memory";
}

/**
 * Makes one sink per name, each a new file in the folder the user picks. Like
 * createSink, call it first thing in the click handler: the picker is called
 * synchronously. Cancel and a lapsed activation reject as isPickerCancel and
 * isPickerLapsed tell. If a file can't be made, the ones made already are removed.
 */
export function createFolderSinks(names: readonly string[]): Promise<Sink[]> {
  const picker = folderPicker();
  if (!picker) {
    return Promise.reject(new Error("no folder picker"));
  }
  let folder: Promise<FolderHandle>;
  try {
    folder = picker.call(globalThis, { mode: "readwrite" });
  } catch (error) {
    return Promise.reject(error);
  }
  return folder.then(async (dir) => {
    const sinks: FileSystemSink[] = [];
    try {
      for (const name of names) {
        const handle = await claim(dir, name);
        let writable: SaveWritable;
        try {
          writable = await handle.createWritable();
        } catch (error) {
          await handle.remove?.().catch(() => {});
          throw error;
        }
        sinks.push(new FileSystemSink(writable, handle));
      }
    } catch (error) {
      await Promise.all(sinks.map((sink) => sink.abort()));
      throw error;
    }
    return sinks;
  });
}

/**
 * Creates the first free name of safeName(name), "name (1).ext" .. "(99)". A
 * file made earlier in the same call exists by now, so two equal names don't collide.
 */
// ponytail: check then create, not atomic; the API has no exclusive create.
async function claim(dir: FolderHandle, name: string): Promise<SaveFileHandle> {
  const safe = safeName(name);
  for (let n = 0; n <= MAX_SUFFIX; n++) {
    const candidate = n === 0 ? safe : fit(safe, ` (${n})`);
    try {
      await dir.getFileHandle(candidate);
      continue; // a file of that name
    } catch (error) {
      if (error instanceof DOMException && error.name === "TypeMismatchError") {
        continue; // a folder of that name
      }
      if (!(error instanceof DOMException && error.name === "NotFoundError")) {
        throw error;
      }
    }
    return dir.getFileHandle(candidate, { create: true });
  }
  throw new Error(`no free file name after (${MAX_SUFFIX})`);
}
