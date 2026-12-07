// What the submitter filled in for a form of several fields, and the bundle it makes
// (docs/decisions/0108-request-bundles.md, point 8).

import { bundleOf } from "@fidant/transfer/bundle";
import type { Field } from "@fidant/transfer/form";
import { fileProblem } from "@fidant/transfer/frames";
import { MAX_TEXT_LENGTH, textFile } from "@fidant/transfer/text-secret";

/** A file field's chosen file, a text field's text, or nothing yet. */
export type Filled = File | string | undefined;

/** Why one filled field can't go: a file's problem, or a text that is too long. */
export function fieldProblem(value: Filled): ReturnType<typeof fileProblem> | "textTooLong" {
  if (typeof value === "string") {
    return value.length > MAX_TEXT_LENGTH ? "textTooLong" : "";
  }
  return value ? fileProblem(value) : "";
}

/** The bundle of every field in order, "tooBig" when it can't go, or undefined until every field is filled and fits. */
export function fill(
  fields: readonly Field[],
  values: readonly Filled[],
): File | "tooBig" | undefined {
  const items: File[] = [];
  for (const [i, field] of fields.entries()) {
    const value = values[i];
    const item =
      field.kind === "text"
        ? typeof value === "string"
          ? textFile(value)
          : undefined
        : value instanceof File && !fileProblem(value)
          ? value
          : undefined;
    if (!item) {
      return undefined;
    }
    items.push(item);
  }
  const bundle = bundleOf(items);
  return fileProblem(bundle) ? "tooBig" : bundle;
}
