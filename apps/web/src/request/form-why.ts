// Why step 1's fields can't make a request yet (decisions 0107, 0108 and 0115), or "" when they can.

import { type Field, formFits, isLabel } from "@fidant/transfer/form";

export type Why =
  | ""
  | "needField"
  | "groupFile"
  | "needLabel"
  | "noOptions"
  | "needOption"
  | "badOption"
  | "sameOption"
  | "tooBig";

/** `fields` as they would go, labels and options trimmed; a group takes no file fields. */
export function formWhy(fields: readonly Field[], group: boolean): Why {
  const options = fields.flatMap((f) => (f.kind === "choice" ? [f.options] : []));
  return fields.length === 0
    ? "needField"
    : group && fields.some((f) => f.kind === "file")
      ? "groupFile"
      : !fields.every((f) => isLabel(f.label))
        ? "needLabel"
        : options.some((list) => list.length === 0)
          ? "noOptions"
          : options.some((list) => list.includes(""))
            ? "needOption"
            : !options.every((list) => list.every(isLabel))
              ? "badOption"
              : options.some((list) => new Set(list).size < list.length)
                ? "sameOption"
                : // The rest: too many options, or a form too long for FORM.
                  // One person's FORM is a byte longer than a group's, and a group can add a one-person link.
                  formFits(fields)
                  ? ""
                  : "tooBig";
}
