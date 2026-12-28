// A request's form: the labelled fields the requester asks for, sent to the
// submitter in the FORM frame (docs/decisions/0107-request-forms.md).
//
// FORM body: exactly FORM_PADDED_BYTES bytes, META's layout (padJson): the
// JSON's byte length as a u16 big-endian, the UTF-8 JSON
// {"group": boolean, "number"?: true, "from"?: string, "fields": [[kind, label], ...]}, then zeros,
// so frame sizes show nothing of the labels, their number, the name or the kind of request. A choice
// field is ["choice", label, multi, [option, ...]] (0115). A group request
// (docs/decisions/0108-group-requests.md) takes any field kind, files capped per
// submission (0116, maxGroupBundleBytes in bundle.ts). `number`, only when true, asks the
// submitter to show the connection's safety number (docs/decisions/0120-request-safety-number.md).
// `from`, only when the requester gave one, is their name (docs/decisions/0145-requester-name.md).

import { FORM_PADDED_BYTES, hasForbiddenCharacters, isFrom, padJson, unpadJson } from "./frames.ts";
import { isSubmissionLimit, MAX_SUBMISSIONS } from "./group-caps.ts";

const FIELD_KINDS = ["file", "text", "choice"] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];
/** A choice field's answer is a text: the picked options, one per line, in the field's order (0115). */
export type Field =
  | { kind: "file" | "text"; label: string }
  | { kind: "choice"; label: string; multi: boolean; options: string[] };

/**
 * The worst form of file and text fields, 10 labels of MAX_LABEL_LENGTH 3-byte characters, fits
 * FORM_PADDED_BYTES (0109). Options or the requester's name can overflow it, so a form with either is
 * checked with formFits.
 */
export const MAX_FIELDS = 10;
export const MAX_LABEL_LENGTH = 60;
export const MAX_OPTIONS = 50;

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

/** Whether a choice may offer `options`: 1 to MAX_OPTIONS labels, no two alike. */
function validOptions(options: readonly unknown[]): options is string[] {
  return (
    options.length > 0 &&
    options.length <= MAX_OPTIONS &&
    options.every((o) => typeof o === "string" && isLabel(o)) &&
    new Set(options).size === options.length
  );
}

function validFields(fields: readonly Field[]): boolean {
  return (
    fields.length > 0 &&
    fields.length <= MAX_FIELDS &&
    fields.every(
      (f) =>
        isKind(f.kind) &&
        isLabel(f.label) &&
        (f.kind !== "choice" || (typeof f.multi === "boolean" && validOptions(f.options))),
    )
  );
}

/** A field as FORM carries it. */
function tuple(f: Field): unknown[] {
  return f.kind === "choice" ? [f.kind, f.label, f.multi, f.options] : [f.kind, f.label];
}

/**
 * A decoded FORM: the fields, whether anyone with the link may submit, as often as they like (0108),
 * whether the requester compares the safety number (0120), and the requester's name, "" without one
 * (0145). Nothing verifies who wrote it.
 */
export type Form = { fields: Field[]; group: boolean; number: boolean; from: string };

/**
 * Encodes a FORM body. Throws if a field or the name is invalid or the form doesn't fit. `number` is
 * written only when true and `from` only when not empty, so any other FORM stays byte for byte as
 * before 0120 and 0145.
 */
export function encodeFields(
  fields: readonly Field[],
  group = false,
  number = false,
  from = "",
): Uint8Array<ArrayBuffer> {
  if (!validFields(fields) || !isFrom(from)) {
    throw new Error("invalid form");
  }
  const body = padJson(
    { group, ...(number && { number }), ...(from && { from }), fields: fields.map(tuple) },
    FORM_PADDED_BYTES,
  );
  if (!body) {
    throw new Error("form does not fit in the FORM frame");
  }
  return body;
}

/**
 * Whether encodeFields takes the form of any link: every field and the name valid, and all of it
 * within FORM_PADDED_BYTES as the longest FORM, one person's with `number` and the name (0145 point 4).
 */
export function formFits(fields: readonly Field[], from = ""): boolean {
  try {
    encodeFields(fields, false, true, from);
    return true;
  } catch {
    return false;
  }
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
  const number: unknown = Object.hasOwn(form, "number") ? Reflect.get(form, "number") : false;
  const from: unknown = Object.hasOwn(form, "from") ? Reflect.get(form, "from") : "";
  const value: unknown = Object.hasOwn(form, "fields") ? Reflect.get(form, "fields") : undefined;
  if (
    typeof group !== "boolean" ||
    typeof number !== "boolean" ||
    !isFrom(from) ||
    !Array.isArray(value) ||
    value.length === 0
  ) {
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
    const [kind, label, multi, options] = entry;
    if (typeof label !== "string" || !isLabel(label)) {
      throw new Error("invalid form");
    }
    if (kind === "choice") {
      if (
        entry.length !== 4 ||
        typeof multi !== "boolean" ||
        !Array.isArray(options) ||
        !validOptions(options)
      ) {
        throw new Error("invalid form");
      }
      fields.push({ kind, label, multi, options });
    } else if (entry.length === 2) {
      fields.push({ kind: kind as "file" | "text", label });
    } else {
      throw new Error("invalid form");
    }
  }
  return { fields, group, number, from };
}

/** The form's only field, or undefined when it has more than one. */
export function singleField(fields: readonly Field[]): Field | undefined {
  return fields.length === 1 ? fields[0] : undefined;
}

/** Whether two forms ask for the same fields in the same order. */
export function sameFields(a: readonly Field[], b: readonly Field[]): boolean {
  return JSON.stringify(a.map(tuple)) === JSON.stringify(b.map(tuple));
}

/**
 * Whether `text` answers a choice field: its options, one per line, each at most once and in the
 * field's order, exactly one line for a single pick and at least one for several (0115).
 */
export function isChoiceAnswer(field: Field & { kind: "choice" }, text: string): boolean {
  const picks = text.split("\n").map((line) => field.options.indexOf(line));
  return (
    (field.multi || picks.length === 1) &&
    picks.every((at, i) => at >= 0 && (i === 0 || at > (picks[i - 1] as number)))
  );
}

/** `fields` as a requester's side sends them: labels and options trimmed. */
export function trimFields(fields: readonly Field[]): Field[] {
  return fields.map((f) => ({
    ...f,
    label: f.label.trim(),
    ...(f.kind === "choice" && { options: f.options.map((option) => option.trim()) }),
  }));
}

/** The longest template fragment, `#t=` excluded, that parseTemplate reads (0119 point 6). */
export const MAX_TEMPLATE_LENGTH = 8192;

/**
 * What a template link carries: the fields, whether step 2 starts on A group, and how many
 * submissions the group's link then stops after, when that isn't MAX_SUBMISSIONS (0119, 0123, 0225).
 */
export type Template = Omit<Form, "number" | "from"> & { max?: number };

/**
 * A template link's fragment, `#t=` and the template as percent-encoded JSON (0119 points 3 and 10).
 * `group` is written only when true, and `max` only for a group that stops before MAX_SUBMISSIONS.
 * The five marks that encodeURIComponent leaves are encoded too, since a shell can act on them (0233 point 9).
 */
export function templateFragment({ fields, group, max }: Template): string {
  const named = fields.map((f) =>
    f.kind === "choice"
      ? { kind: f.kind, label: f.label, options: f.options, ...(f.multi && { multi: true }) }
      : { kind: f.kind, label: f.label },
  );
  const limit = group && isSubmissionLimit(max) && max !== MAX_SUBMISSIONS && { max };
  const json = JSON.stringify({ v: 1, ...(group && { group }), ...limit, fields: named });
  const encoded = encodeURIComponent(json).replace(
    /[!'()*]/g,
    (mark) => `%${mark.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `#t=${encoded}`;
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** An own property of a parsed JSON object, so nothing comes from its prototype. */
function own(o: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(o, key) ? o[key] : undefined;
}

/**
 * Reads a template from a `location.hash`: undefined when it holds no `#t=`, "invalid" when the
 * template is malformed or breaks a rule of FORM, else its fields, its group, false when left out
 * (0123), and its max when it has one, which only a group's may (0225). Untrusted input, all or nothing (0119).
 */
export function parseTemplate(hash: string): Template | "invalid" | undefined {
  if (!hash.startsWith("#t=")) {
    return undefined;
  }
  const raw = hash.slice(3);
  if (raw.length > MAX_TEMPLATE_LENGTH) {
    return "invalid";
  }
  let template: unknown;
  try {
    template = JSON.parse(decodeURIComponent(raw));
  } catch {
    return "invalid";
  }
  if (!plainObject(template) || own(template, "v") !== 1) {
    return "invalid";
  }
  const group = own(template, "group");
  const max = own(template, "max");
  const entries = own(template, "fields");
  if ((group !== undefined && typeof group !== "boolean") || !Array.isArray(entries)) {
    return "invalid";
  }
  if (max !== undefined && !(group && isSubmissionLimit(max))) {
    return "invalid";
  }
  const fields: Field[] = [];
  for (const entry of entries) {
    if (!plainObject(entry)) {
      return "invalid";
    }
    const [kind, label, options, multi] = ["kind", "label", "options", "multi"].map((k) =>
      own(entry, k),
    );
    if (typeof kind !== "string" || !isKind(kind) || typeof label !== "string") {
      return "invalid";
    }
    if (kind !== "choice") {
      fields.push({ kind, label });
    } else if (Array.isArray(options) && (multi === undefined || typeof multi === "boolean")) {
      fields.push({ kind, label, multi: multi ?? false, options: options as string[] });
    } else {
      return "invalid";
    }
  }
  // formFits checks every label and option (validFields) and the whole form against FORM.
  return formFits(fields)
    ? { fields, group: group ?? false, ...(max !== undefined && { max }) }
    : "invalid";
}
