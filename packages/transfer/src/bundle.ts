// A bundle: the answer to a request form of two or more fields, sent as one
// plain transfer (docs/decisions/0109-request-bundles.md).
//
// Bytes: the manifest's byte length as a u32 big-endian, the UTF-8 JSON
// manifest [[name, type, size], ...] with one entry per field in the form's
// order, then the items' bytes back to back in the same order. A text item is
// [TEXT_NAME, TEXT_TYPE, bytes], so isTextOffer tells it from a file.

import type { Field, FieldKind } from "./form.ts";
import { fileProblem } from "./frames.ts";
import { isTextOffer, MAX_TEXT_BYTES } from "./text-secret.ts";

export const BUNDLE_NAME = "bundle";
export const BUNDLE_TYPE = "application/x-fidant-bundle";
const MAX_MANIFEST_BYTES = 16 * 1024;

export type BundleItem = {
  label: string;
  kind: FieldKind;
  name: string;
  type: string;
  size: number;
  blob: Blob;
};

/** The bundle of `items`, one per field in the form's order. The items go in by reference, uncopied. */
export function bundleOf(items: readonly File[]): File {
  const manifest = new TextEncoder().encode(
    JSON.stringify(items.map((item) => [item.name, item.type, item.size])),
  );
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, manifest.length);
  return new File([length, manifest, ...items], BUNDLE_NAME, { type: BUNDLE_TYPE });
}

/** The largest bundle that readBundle takes for a form of `texts` text fields. */
export function maxTextBundleBytes(texts: number): number {
  return 4 + MAX_MANIFEST_BYTES + texts * MAX_TEXT_BYTES;
}

/** Each item of `blob` under its field's label, or undefined unless the bundle answers `fields` exactly (0109 point 3). */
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
  let manifest: unknown;
  try {
    const bytes = await blob.slice(4, 4 + length).arrayBuffer();
    manifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
  if (!Array.isArray(manifest) || manifest.length !== fields.length) {
    return undefined;
  }
  const items: BundleItem[] = [];
  let offset = 4 + length;
  for (const [i, field] of fields.entries()) {
    const entry: unknown = manifest[i];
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
    const item = { name, type, size };
    const fits =
      field.kind === "text" ? isTextOffer(item) : !isTextOffer(item) && fileProblem(item) === "";
    if (!fits) {
      return undefined;
    }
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
