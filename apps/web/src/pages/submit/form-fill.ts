// What the submitter filled in for a form, and the items its bundle holds
// (docs/decisions/0109-request-bundles.md, point 8).

import { bundleSource, MAX_GROUP_FILES_BYTES } from "@fidant/transfer/bundle";
import { type Field, isChoiceAnswer } from "@fidant/transfer/form";
import { fileProblem } from "@fidant/transfer/frames";
import type { FileSource } from "@fidant/transfer/send-file";
import { MAX_TEXT_LENGTH, textFile } from "@fidant/transfer/text-secret";

/** A file field's chosen file, a text field's text, a choice field's picks one per line, or nothing yet. */
export type Filled = File | string | undefined;

/** Files a read failed for, each with the message its field shows until another one is chosen. */
export type LostFiles = ReadonlyMap<FileSource, "pickedLostField" | "pickedLostSubmitted">;

/** Why one filled field can't go: a file's problem or its loss, or a text that is too long. */
export function fieldProblem(value: Filled, lost: LostFiles = new Map()) {
  if (typeof value === "string") {
    return value.length > MAX_TEXT_LENGTH ? "textTooLong" : "";
  }
  return value ? (lost.get(value) ?? fileProblem(value)) : "";
}

/**
 * Every field's item in order, "tooBig" when their bundle can't go, "groupTooBig" when a group
 * request's files total more than it takes (0116 point 5), or undefined until every field is
 * filled and fits.
 */
export function fill(
  fields: readonly Field[],
  values: readonly Filled[],
  group = false,
  lost?: LostFiles,
): File[] | "tooBig" | "groupTooBig" | undefined {
  const items: File[] = [];
  for (const [i, field] of fields.entries()) {
    const value = values[i];
    const item =
      field.kind === "file"
        ? value instanceof File && !fieldProblem(value, lost)
          ? value
          : undefined
        : typeof value === "string" && (field.kind !== "choice" || isChoiceAnswer(field, value))
          ? textFile(value)
          : undefined;
    if (!item) {
      return undefined;
    }
    items.push(item);
  }
  if (fileProblem(bundleSource(items))) {
    return "tooBig";
  }
  const files = items.filter((_, i) => fields[i]?.kind === "file");
  return group && files.reduce((n, f) => n + f.size, 0) > MAX_GROUP_FILES_BYTES
    ? "groupTooBig"
    : items;
}
