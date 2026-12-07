// A request's form: the labelled fields the requester asks for, sent to the
// submitter in the FORM frame (docs/decisions/0107-request-forms.md).
//
// FORM body: exactly FORM_PADDED_BYTES bytes, META's layout (padJson): the
// JSON's byte length as a u16 big-endian, the UTF-8 JSON [[kind, label], ...],
// then zeros, so frame sizes show nothing of the labels or their number.

import { hasForbiddenCharacters, padJson, unpadJson } from "./frames.ts";

export const FIELD_KINDS = ["file", "text"] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];
export type Field = { kind: FieldKind; label: string };

/** FID-758 raises it; the code already takes a list. */
export const MAX_FIELDS = 1;
export const MAX_LABEL_LENGTH = 60;
/** Every FORM body is padded to exactly this many bytes. */
export const FORM_PADDED_BYTES = 2048;

/** A form with a field kind this release doesn't know: the page needs a reload, the CLI an upgrade. */
export class UnknownFieldKindError extends Error {
  constructor() {
    super("form has a field kind this version doesn't know");
    this.name = "UnknownFieldKindError";
  }
}

/** Whether `label` may head a field: 1 to MAX_LABEL_LENGTH characters, none that signaling refuses. */
export function isLabel(label: string): boolean {
  return label.length > 0 && label.length <= MAX_LABEL_LENGTH && !hasForbiddenCharacters(label);
}

function isKind(kind: string): kind is FieldKind {
  return (FIELD_KINDS as readonly string[]).includes(kind);
}

function validFields(fields: readonly Field[]): boolean {
  return (
    fields.length > 0 &&
    fields.length <= MAX_FIELDS &&
    fields.every((f) => isKind(f.kind) && isLabel(f.label))
  );
}

/** Encodes a FORM body. Throws if a field is invalid or the form doesn't fit. */
export function encodeFields(fields: readonly Field[]): Uint8Array<ArrayBuffer> {
  if (!validFields(fields)) {
    throw new Error("invalid form");
  }
  const body = padJson(
    fields.map((f) => [f.kind, f.label]),
    FORM_PADDED_BYTES,
  );
  if (!body) {
    throw new Error("form does not fit in the FORM frame");
  }
  return body;
}

/** Whether these fields make a valid form that fits in FORM, as metaFits does for META. */
export function formFits(fields: readonly Field[]): boolean {
  try {
    encodeFields(fields);
    return true;
  } catch {
    return false;
  }
}

/**
 * Parses a decrypted FORM body. Throws UnknownFieldKindError if the form is
 * well-formed but has a kind this release doesn't know (a newer field may carry
 * more than a label, so its tuple isn't checked), and a plain Error for anything
 * else malformed.
 */
export function decodeFields(body: Uint8Array): Field[] {
  const value = unpadJson(body, FORM_PADDED_BYTES, "FORM");
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_FIELDS) {
    throw new Error("invalid form");
  }
  if (!value.every((entry) => Array.isArray(entry) && typeof entry[0] === "string")) {
    throw new Error("invalid form");
  }
  const entries = value as [string, ...unknown[]][];
  if (entries.some(([kind]) => !isKind(kind))) {
    throw new UnknownFieldKindError();
  }
  const fields: Field[] = [];
  for (const entry of entries) {
    const [kind, label] = entry;
    if (entry.length !== 2 || typeof label !== "string" || !isLabel(label)) {
      throw new Error("invalid form");
    }
    fields.push({ kind: kind as FieldKind, label });
  }
  return fields;
}

/** The form's only field, or undefined when it has more than one. */
export function singleField(fields: readonly Field[]): Field | undefined {
  return fields.length === 1 ? fields[0] : undefined;
}

/** Whether two forms ask for the same fields in the same order. */
export function sameFields(a: readonly Field[], b: readonly Field[]): boolean {
  return (
    a.length === b.length && a.every((f, i) => f.kind === b[i]?.kind && f.label === b[i]?.label)
  );
}
