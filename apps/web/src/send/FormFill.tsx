// The submit page's form of several fields: one input per field under its label, every one
// required. Once every field is filled and fits, it hands the page their items, which it bundles
// (docs/decisions/0109-request-bundles.md, point 8).

import type { Field } from "@fidant/transfer/form";
import { MAX_TEXT_LENGTH } from "@fidant/transfer/text-secret";
import { useState } from "preact/hooks";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { useI18n } from "../i18n/I18n.tsx";
import { field, secretBox } from "../ui.tsx";
import { type Filled, fieldProblem, fill } from "./form-fill.ts";

export function FormFill({
  fields,
  id,
  disabled,
  onFill,
}: {
  fields: readonly Field[];
  /** The page's element ID for `name`. */
  id: (name: string) => string;
  disabled: boolean;
  /** Every field's item once every field is filled and fits, else undefined. */
  onFill: (items: File[] | undefined) => void;
}) {
  const { t } = useI18n();
  const [values, setValues] = useState<Filled[]>([]);
  const [tooBig, setTooBig] = useState(false);
  const change = (i: number, value: Filled) => {
    const next = [...values];
    next[i] = value;
    setValues(next);
    const items = fill(fields, next);
    setTooBig(items === "tooBig");
    onFill(Array.isArray(items) ? items : undefined);
  };
  return (
    <div class="my-8 flex flex-col gap-6">
      {fields.map((f, i) => {
        const key = id(`field-${i}`);
        const value = values[i];
        const problem = fieldProblem(value);
        const hint = f.kind === "text" ? `${key}-hint` : "";
        return (
          // The form can't change while the page shows it, so the index is a stable key.
          <div key={i} class={field}>
            <Label htmlFor={key}>{f.label}</Label>
            {f.kind === "text" ? (
              <textarea
                id={key}
                {...secretBox}
                disabled={disabled}
                required
                onInput={(event) => change(i, event.currentTarget.value)}
                aria-invalid={problem ? "true" : "false"}
                aria-describedby={problem ? `${key}-error ${hint}` : hint}
              />
            ) : (
              <Input
                id={key}
                type="file"
                disabled={disabled}
                required
                onChange={(event) => change(i, event.currentTarget.files?.[0])}
                aria-invalid={problem ? "true" : "false"}
                aria-describedby={problem ? `${key}-error` : undefined}
              />
            )}
            {hint && (
              <p id={hint} class="m-0 text-[0.9rem] text-muted-foreground">
                {t.secret.hint(MAX_TEXT_LENGTH)}
              </p>
            )}
            {/* Always rendered so the problem is announced; a text's count stays outside the
                status so each key isn't read out. */}
            <p id={`${key}-error`} class={problem ? "m-0 text-destructive" : "sr-only"}>
              {problem === "textTooLong" &&
                typeof value === "string" &&
                `${t.secret.count(value.length, MAX_TEXT_LENGTH)} `}
              <span role="status">
                {problem === "textTooLong"
                  ? t.secret.tooLong
                  : problem && t.send.fileError[problem]}
              </span>
            </p>
          </div>
        );
      })}
      {tooBig && (
        <p class="m-0 text-destructive" role="alert">
          {t.submit.tooBig}
        </p>
      )}
    </div>
  );
}
