// A request's form: the labelled fields the requester asks for, sent to the
// submitter in the FORM frame (docs/decisions/0107-request-forms.md).
//
// FORM body: exactly FORM_PADDED_BYTES bytes, META's layout (padJson): the
// JSON's byte length as a u16 big-endian, the UTF-8 JSON
// {"group": boolean, "fields": [[kind, label], ...]}, then zeros, so frame sizes
// show nothing of the labels, their number or the kind of request. A group
// request (docs/decisions/0108-group-requests.md) takes text fields only.

import { FORM_PADDED_BYTES, hasForbiddenCharacters, padJson, unpadJson } from "./frames.ts";

const FIELD_KINDS = ["file", "text"] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];
export type Field = { kind: FieldKind; label: string };

/** The worst form, 10 labels of MAX_LABEL_LENGTH 3-byte characters, fits FORM_PADDED_BYTES (0108). */
export const MAX_FIELDS = 10;
export const MAX_LABEL_LENGTH = 60;

/** A form with a field kind this release doesn't know: the page needs a reload, the CLI an upgrade. */
export class UnknownFieldKindError extends Error {
  constructor() {
    super("form has a field kind this version doesn't know");
    this.name = "UnknownFieldKindError";
  }
}

/**
 * Whether `label` may head a field: 1 to MAX_LABEL_LENGTH characters, well-formed UTF-16 (a lone
 * surrogate JSON-escapes to 6 bytes, so 10 such labels wouldn't fit FORM), none that signaling refuses.
 */
export function isLabel(label: string): boolean {
  return (
    label.length > 0 &&
    label.length <= MAX_LABEL_LENGTH &&
    label.isWellFormed() &&
    !hasForbiddenCharacters(label)
  );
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

/** A decoded FORM: the fields, and whether anyone with the link may submit, as often as they like (0108). */
export type Form = { fields: Field[]; group: boolean };

/** Encodes a FORM body. Throws if a field is invalid, a group asks for a file, or the form doesn't fit. */
export function encodeFields(fields: readonly Field[], group = false): Uint8Array<ArrayBuffer> {
  if (!validFields(fields) || (group && fields.some((f) => f.kind !== "text"))) {
    throw new Error("invalid form");
  }
  const body = padJson({ group, fields: fields.map((f) => [f.kind, f.label]) }, FORM_PADDED_BYTES);
  if (!body) {
    throw new Error("form does not fit in the FORM frame");
  }
  return body;
}

/**
 * Parses a decrypted FORM body. Throws UnknownFieldKindError if the form is
 * well-formed but has a kind this release doesn't know (a newer field may carry
 * more than a label, so its tuple isn't checked), and a plain Error for anything
 * else malformed. It doesn't cap the count: a newer page may ask for more fields than
 * MAX_FIELDS, and the caller says it can't fill them (0107).
 */
export function decodeFields(body: Uint8Array): Form {
  const form = unpadJson(body, FORM_PADDED_BYTES, "FORM");
  if (typeof form !== "object" || form === null || Array.isArray(form)) {
    throw new Error("invalid form");
  }
  const group: unknown = Object.hasOwn(form, "group") ? Reflect.get(form, "group") : undefined;
  const value: unknown = Object.hasOwn(form, "fields") ? Reflect.get(form, "fields") : undefined;
  if (typeof group !== "boolean" || !Array.isArray(value) || value.length === 0) {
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
  if (group && fields.some((f) => f.kind !== "text")) {
    throw new Error("invalid form");
  }
  return { fields, group };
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
