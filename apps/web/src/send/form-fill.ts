// What the submitter filled in for a form of several fields, or of a lone choice field, and what
// it sends: the bundle (docs/decisions/0109-request-bundles.md, point 8), or a lone field's text.

import { bundleOf } from "@fidant/transfer/bundle";
import { type Field, isChoiceAnswer } from "@fidant/transfer/form";
import { fileProblem } from "@fidant/transfer/frames";
import { MAX_TEXT_LENGTH, textFile } from "@fidant/transfer/text-secret";

/** A file field's chosen file, a text field's text, a choice field's picks one per line, or nothing yet. */
export type Filled = File | string | undefined;

/** Why one filled field can't go: a file's problem, or a text that is too long. */
export function fieldProblem(value: Filled): ReturnType<typeof fileProblem> | "textTooLong" {
  if (typeof value === "string") {
    return value.length > MAX_TEXT_LENGTH ? "textTooLong" : "";
  }
  return value ? fileProblem(value) : "";
}

/**
 * The bundle of every field in order, or a lone field's item, which travels as a plain transfer
 * (0109); "tooBig" when it can't go, or undefined until every field is filled and fits.
 */
export function fill(
  fields: readonly Field[],
  values: readonly Filled[],
): File | "tooBig" | undefined {
  const items: File[] = [];
  for (const [i, field] of fields.entries()) {
    const value = values[i];
    const item =
      field.kind === "file"
        ? value instanceof File && !fileProblem(value)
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
  const sent = items.length === 1 ? (items[0] as File) : bundleOf(items);
  return fileProblem(sent) ? "tooBig" : sent;
}
