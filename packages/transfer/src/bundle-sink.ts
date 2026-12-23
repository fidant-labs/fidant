// Reads a bundle as it streams. Not in bundle.ts, which the send page loads too.

import {
  answersChoices,
  type BundleEntry,
  entriesAnswer,
  MAX_MANIFEST_BYTES,
  parseManifest,
} from "./bundle.ts";
import type { Field } from "./form.ts";
import { fileProblem } from "./frames.ts";
import { ReceiveError, type Sink } from "./receive-file.ts";
import { abortable } from "./send-file.ts";
import { isTextOffer, TEXT_TYPE } from "./text-secret.ts";

/** Whether a send may hold `entries`: at most `maxItems`, at most one of them a secret, and files the send page would take. */
function maySend(entries: readonly BundleEntry[], maxItems: number): boolean {
  return (
    entries.length <= maxItems &&
    entries.filter((entry) => entry.type === TEXT_TYPE).length <= 1 &&
    entries.every((entry) =>
      entry.type === TEXT_TYPE ? isTextOffer(entry) : fileProblem(entry) === "",
    )
  );
}

export type BundleSinkOptions = {
  /** META's size: the whole bundle's, header included. */
  size: number;
  /**
   * One sink per entry, in order, called once the manifest checks out. Must reject when the
   * attempt ends: receiveFile waits for a pending write before it aborts the sink.
   */
  open(entries: BundleEntry[]): Promise<Sink[]>;
} & (
  | {
      /** The most items the bundle may hold, at most one of them a text. */
      maxItems: number;
      fields?: undefined;
    }
  | {
      maxItems?: undefined;
      /**
       * A request's form, which the bundle must answer (0174): its manifest before `open`
       * (entriesAnswer), and each choice once its text is in, while abort() can still remove
       * every file. Anything else throws ReceiveError("mismatch").
       */
      fields: readonly Field[];
    }
);

/**
 * Reads a bundle as it streams (0111 point 4): buffers the header, checks the manifest, then
 * writes each item to its own sink and closes the sinks only in close(), after END's checksum has matched. Anything
 * wrong with the bundle throws ReceiveError("invalid"), or with `fields` "mismatch".
 */
export class BundleSink implements Sink {
  /** What each item's sink returned from close(), in order. */
  readonly blobs: (Blob | undefined)[] = [];
  private readonly options: BundleSinkOptions;
  private buffered = new Uint8Array(0);
  private manifest: BundleEntry[] | undefined;
  private sinks: Sink[] | undefined;
  /** Bytes of the bundle written so far, once the header is in. */
  private offset = 0;
  private item = 0;
  private itemEnd = 0;
  private readonly stopped = new AbortController();
  private closed = false;

  constructor(options: BundleSinkOptions) {
    this.options = options;
  }

  /** The manifest's entries, once the header checked out: set before any item's byte is written. */
  get entries(): readonly BundleEntry[] | undefined {
    return this.manifest;
  }

  async write(chunk: Uint8Array): Promise<void> {
    this.stopped.signal.throwIfAborted();
    let rest: Uint8Array | undefined = chunk;
    if (!this.sinks) {
      rest = await this.readHeader(chunk);
    }
    if (rest) {
      await this.route(rest);
    }
  }

  /** Resolves with what the lone item's sink returned; undefined for any other count (FID-774 reads `blobs`). */
  async close(): Promise<Blob | undefined> {
    if (!this.manifest || this.item < this.manifest.length) {
      throw this.refused("the bundle ended before its items did");
    }
    // Only now, after END's checksum, does an item's sink keep its file: until then abort() can still remove it.
    for (const [i, sink] of (this.sinks as Sink[]).entries()) {
      if (!(i in this.blobs)) {
        this.blobs[i] = await sink.close();
      }
    }
    this.closed = true;
    return this.blobs.length === 1 ? this.blobs[0] : undefined;
  }

  async abort(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.stopped.abort(new Error("the bundle was discarded"));
    await Promise.all(
      (this.sinks ?? []).map((sink) => (sink.discard ?? sink.abort).call(sink).catch(() => {})),
    );
  }

  /** Buffers the header; once it is complete, checks it, opens the item sinks and returns the bytes after it. */
  private async readHeader(chunk: Uint8Array): Promise<Uint8Array | undefined> {
    const bytes = new Uint8Array(this.buffered.length + chunk.length);
    bytes.set(this.buffered);
    bytes.set(chunk, this.buffered.length);
    this.buffered = bytes;
    if (bytes.length < 4) {
      return undefined;
    }
    const length = new DataView(bytes.buffer).getUint32(0);
    if (length > MAX_MANIFEST_BYTES || 4 + length > this.options.size) {
      throw this.refused("the bundle's manifest is too long");
    }
    if (bytes.length < 4 + length) {
      return undefined;
    }
    const entries = parseManifest(bytes.subarray(4, 4 + length));
    const { fields, maxItems, size } = this.options;
    if (
      !entries?.length ||
      !(fields ? entriesAnswer(fields, entries) : maySend(entries, maxItems)) ||
      entries.reduce((sum, entry) => sum + entry.size, 4 + length) !== size
    ) {
      throw this.refused("the bundle's manifest is not valid");
    }
    const opening = this.options.open(entries);
    // Sinks that arrive after abort() are discarded.
    opening.then(
      (late) => {
        if (this.stopped.signal.aborted) {
          for (const sink of late) {
            void sink.abort().catch(() => {});
          }
        }
      },
      () => {},
    );
    this.sinks = await abortable(opening, this.stopped.signal);
    this.manifest = entries;
    this.buffered = new Uint8Array(0);
    this.offset = 4 + length;
    this.itemEnd = this.offset + (entries[0] as BundleEntry).size;
    await this.skipFull();
    return bytes.subarray(4 + length);
  }

  private refused(message: string): ReceiveError {
    return new ReceiveError(this.options.fields ? "mismatch" : "invalid", message);
  }

  /** Writes bytes after the header to the items they belong to. */
  private async route(chunk: Uint8Array): Promise<void> {
    const sinks = this.sinks as Sink[];
    let at = 0;
    while (at < chunk.length) {
      const sink = sinks[this.item];
      if (!sink) {
        throw this.refused("the bundle runs past its items");
      }
      const take = Math.min(chunk.length - at, this.itemEnd - this.offset);
      await sink.write(chunk.subarray(at, at + take));
      at += take;
      this.offset += take;
      await this.skipFull();
    }
  }

  /** Moves past every complete item, empty items included. Their sinks close only in close(), but for a form's choice, closed and checked here. */
  private async skipFull(): Promise<void> {
    const entries = this.manifest as BundleEntry[];
    while (this.item < entries.length && this.offset === this.itemEnd) {
      const field = this.options.fields?.[this.item];
      if (field?.kind === "choice") {
        const blob = await (this.sinks as Sink[])[this.item]?.close();
        this.blobs[this.item] = blob;
        if (!blob || !(await answersChoices([field], [blob]))) {
          throw this.refused("a choice isn't one of its field's options");
        }
      }
      this.item++;
      this.itemEnd += entries[this.item]?.size ?? 0;
    }
  }
}
