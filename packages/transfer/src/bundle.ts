// A bundle: every transfer (0114), the answer to a request form
// (docs/decisions/0109-request-bundles.md) and every send to a recipient link
// (0111), one item included.
//
// Bytes: the manifest's byte length as a u32 big-endian, the UTF-8 JSON
// manifest [[name, type, size], ...] with one entry per field in the form's
// order, then the items' bytes back to back in the same order. A text item is
// [TEXT_NAME, TEXT_TYPE, bytes], so isTextOffer tells it from a file.

import { type Field, type FieldKind, isChoiceAnswer } from "./form.ts";
import { fileProblem } from "./frames.ts";
import { ReceiveError, type Sink } from "./receive-file.ts";
import { abortable, type FileSource } from "./send-file.ts";
import { decodeText, isTextOffer, MAX_TEXT_BYTES, TEXT_TYPE } from "./text-secret.ts";

export const BUNDLE_NAME = "bundle";
export const BUNDLE_TYPE = "application/x-fidant-bundle";
/** Whether an offer is a bundle: every transfer is one (decision 0114). */
export function isBundle(offer: { name: string; type: string }): boolean {
  return offer.name === BUNDLE_NAME && offer.type === BUNDLE_TYPE;
}

const MAX_MANIFEST_BYTES = 16 * 1024;
/** The most items one send may hold, at most one of them a secret. */
export const MAX_ITEMS = 10;

export type BundleItem = {
  label: string;
  kind: FieldKind;
  name: string;
  type: string;
  size: number;
  blob: Blob;
};

/** One item of a manifest. */
export type BundleEntry = { name: string; type: string; size: number };

/** The bundle's bytes before its items: the manifest's length, then the manifest. */
function header(items: readonly BundleEntry[]): Uint8Array<ArrayBuffer> {
  const manifest = new TextEncoder().encode(
    JSON.stringify(items.map((item) => [item.name, item.type, item.size])),
  );
  const bytes = new Uint8Array(4 + manifest.length);
  new DataView(bytes.buffer).setUint32(0, manifest.length);
  bytes.set(manifest, 4);
  return bytes;
}

/** The bundle of `items`, one per field in the form's order. The items go in by reference, uncopied. */
export function bundleOf(items: readonly File[]): File {
  return new File([header(items), ...items], BUNDLE_NAME, { type: BUNDLE_TYPE });
}

/**
 * The bundle of `items` as a FileSource, for items that aren't Blobs (a file `fidant browser`
 * hands over). It reads each item only through slices of it, and never an empty one.
 */
export function bundleSource(items: readonly FileSource[]): FileSource {
  const head = header(items);
  const size = items.reduce((sum, item) => sum + item.size, head.length);
  return {
    name: BUNDLE_NAME,
    type: BUNDLE_TYPE,
    size,
    slice: (start, end) => ({
      async arrayBuffer() {
        const out = new Uint8Array(end - start);
        out.set(head.subarray(start, end));
        let at = head.length;
        for (const item of items) {
          const from = Math.max(start, at);
          const to = Math.min(end, at + item.size);
          if (from < to) {
            const bytes = await item.slice(from - at, to - at).arrayBuffer();
            out.set(new Uint8Array(bytes), from - start);
          }
          at += item.size;
        }
        return out.buffer;
      },
    }),
  };
}

/** The entries of a manifest's bytes, or undefined unless it is a JSON list of [name, type, size]. */
function parseManifest(bytes: Uint8Array): BundleEntry[] | undefined {
  let manifest: unknown;
  try {
    manifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
  if (!Array.isArray(manifest)) {
    return undefined;
  }
  const entries: BundleEntry[] = [];
  for (const entry of manifest as unknown[]) {
    if (!Array.isArray(entry) || entry.length !== 3) {
      return undefined;
    }
    const [name, type, size] = entry as unknown[];
    if (
      typeof name !== "string" ||
      typeof type !== "string" ||
      typeof size !== "number" ||
      !Number.isSafeInteger(size) ||
      size < 0
    ) {
      return undefined;
    }
    entries.push({ name, type, size });
  }
  return entries;
}

/** The largest bundle that readBundle takes for a form of `texts` text fields. */
export function maxTextBundleBytes(texts: number): number {
  return 4 + MAX_MANIFEST_BYTES + texts * MAX_TEXT_BYTES;
}

/** The most bytes of files one group submission may hold (0116 point 2). */
export const MAX_GROUP_FILES_BYTES = 32 * 1024 * 1024;

/**
 * The largest bundle a group request takes at its offer (0116 point 2): every field as a text at
 * most, plus MAX_GROUP_FILES_BYTES of files when the form asks for one.
 */
export function maxGroupBundleBytes(fields: readonly Field[]): number {
  return (
    maxTextBundleBytes(fields.length) +
    (fields.some((f) => f.kind === "file") ? MAX_GROUP_FILES_BYTES : 0)
  );
}

/**
 * Whether a manifest's entries answer `fields` exactly (0109 point 3): one per field, in order, a
 * text for a text or choice field and a file the send page would take for a file field. The receive
 * page checks it in BundleSink, or for a group in readBundle, the CLI on the streamed manifest.
 */
export function entriesAnswer(fields: readonly Field[], entries: readonly BundleEntry[]): boolean {
  return (
    entries.length === fields.length &&
    fields.every((field, i) => {
      const entry = entries[i] as BundleEntry;
      return field.kind === "file"
        ? !isTextOffer(entry) && fileProblem(entry) === ""
        : isTextOffer(entry);
    })
  );
}

/**
 * Whether every choice field's answer is one its field allows (0115), with `blobs` the answers in
 * the form's order: checked before RECEIPT, so a bad pick takes the mismatch refusal.
 */
export async function answersChoices(
  fields: readonly Field[],
  blobs: readonly Blob[],
): Promise<boolean> {
  for (const [i, field] of fields.entries()) {
    const blob = blobs[i];
    if (field.kind === "choice" && !(blob && isChoiceAnswer(field, await decodeText(blob)))) {
      return false;
    }
  }
  return true;
}

/** Each item of `blob` under its field's label, or undefined unless the bundle answers `fields` exactly (entriesAnswer). */
export async function readBundle(
  blob: Blob,
  fields: readonly Field[],
): Promise<BundleItem[] | undefined> {
  if (blob.size < 4) {
    return undefined;
  }
  const length = new DataView(await blob.slice(0, 4).arrayBuffer()).getUint32(0);
  if (length > MAX_MANIFEST_BYTES) {
    return undefined;
  }
  const entries = parseManifest(new Uint8Array(await blob.slice(4, 4 + length).arrayBuffer()));
  if (!entries || !entriesAnswer(fields, entries)) {
    return undefined;
  }
  const items: BundleItem[] = [];
  let offset = 4 + length;
  for (const [i, field] of fields.entries()) {
    const item = entries[i] as BundleEntry;
    const { size } = item;
    items.push({
      label: field.label,
      kind: field.kind,
      ...item,
      blob: blob.slice(offset, offset + size, "application/octet-stream"),
    });
    offset += size;
  }
  return offset === blob.size ? items : undefined;
}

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
      throw invalid("the bundle ended before its items did");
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
    return this.options.fields ? new ReceiveError("mismatch", message) : invalid(message);
  }

  /** Writes bytes after the header to the items they belong to. */
  private async route(chunk: Uint8Array): Promise<void> {
    const sinks = this.sinks as Sink[];
    let at = 0;
    while (at < chunk.length) {
      const sink = sinks[this.item];
      if (!sink) {
        throw invalid("the bundle runs past its items");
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

function invalid(message: string): ReceiveError {
  return new ReceiveError("invalid", message);
}
