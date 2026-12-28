// A bundle: every transfer (0114), the answer to a request form
// (docs/decisions/0109-request-bundles.md) and every send to a recipient link
// (0111), one item included.
//
// Bytes: the manifest's byte length as a u32 big-endian, the UTF-8 JSON
// manifest [[name, type, size], ...] with one entry per field in the form's
// order and maybe spaces after it (0221), then the items' bytes back to back in
// the same order. A text item is [TEXT_NAME, TEXT_TYPE, bytes], so isTextOffer
// tells it from a file.

import { type Field, type FieldKind, isChoiceAnswer } from "./form.ts";
import { fileProblem } from "./frames.ts";
import type { FileSource } from "./send-file.ts";
import { decodeText, isTextOffer, MAX_TEXT_BYTES } from "./text-secret.ts";

export const BUNDLE_NAME = "bundle";
export const BUNDLE_TYPE = "application/x-fidant-bundle";
/** Whether an offer is a bundle: every transfer is one (decision 0114). */
export function isBundle(offer: { name: string; type: string }): boolean {
  return offer.name === BUNDLE_NAME && offer.type === BUNDLE_TYPE;
}

export const MAX_MANIFEST_BYTES = 16 * 1024;
/** The most items one send may hold, files and secrets together. */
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

/** The bundle's bytes before its items: the manifest's length, then the manifest and `spaces`. */
function header(items: readonly BundleEntry[], spaces = 0): Uint8Array<ArrayBuffer> {
  const manifest = new TextEncoder().encode(
    JSON.stringify(items.map((item) => [item.name, item.type, item.size])) + " ".repeat(spaces),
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
 * Spaces after the manifest keep its size, and so its META, out of `usedSizes` (0221).
 */
export function bundleSource(
  items: readonly FileSource[],
  usedSizes: ReadonlySet<number> = new Set(),
): FileSource {
  const unspaced = items.reduce((sum, item) => sum + item.size, header(items).length);
  let size = unspaced;
  while (usedSizes.has(size)) {
    size++;
  }
  const head = header(items, size - unspaced);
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
export function parseManifest(bytes: Uint8Array): BundleEntry[] | undefined {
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
