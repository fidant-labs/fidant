// What the submit page asks for. A lone file field is a drop box (FileBox), whose file the page
// checks and keeps. FormFill is every other form, of several fields or of a lone text or choice: one
// input per field under its label, or a choice's radios or checkboxes under its legend, every field
// required. Once every field is filled and fits, it hands the page their items, which it bundles
// (docs/decisions/0109-request-bundles.md, point 8).

import type { Field } from "@fidant/transfer/form";
import type { FileSource } from "@fidant/transfer/send-file";
import { MAX_TEXT_LENGTH } from "@fidant/transfer/text-secret";
import { useState } from "preact/hooks";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { FileDrop } from "../../components/FileDrop.tsx";
import { FileRow } from "../../components/FileRow.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import type { Messages } from "../../i18n/site-en.ts";
import { formatBytes } from "../../lib/format.ts";
import { field, fieldError, hint, secretBox } from "../../ui.tsx";
import { type Filled, fieldProblem, fill } from "./form-fill.ts";

export function FormFill({
  fields,
  id,
  disabled,
  group,
  onFill,
}: {
  fields: readonly Field[];
  /** The page's element ID for `name`. */
  id: (name: string) => string;
  disabled: boolean;
  /** A group request's form, whose files may total at most MAX_GROUP_FILES_BYTES (decision 0116). */
  group: boolean;
  /** Every field's item once every field is filled and fits, else undefined. */
  onFill: (items: File[] | undefined) => void;
}) {
  const { t } = useI18n();
  const [values, setValues] = useState<Filled[]>([]);
  const [tooBig, setTooBig] = useState<"tooBig" | "groupTooBig" | "">("");
  const change = (i: number, value: Filled) => {
    const next = [...values];
    next[i] = value;
    setValues(next);
    const items = fill(fields, next, group);
    setTooBig(Array.isArray(items) ? "" : (items ?? ""));
    onFill(Array.isArray(items) ? items : undefined);
  };
  return (
    <div class="my-8 flex flex-col gap-6">
      {fields.map((f, i) => {
        const key = id(`field-${i}`);
        if (f.kind === "choice") {
          const hintId = `${key}-hint`;
          return (
            // A choice can't be too long or a bad file, so it has no problem to show. Its picks go
            // one per line in the field's order, which is the order of its inputs.
            <fieldset
              key={i}
              class="m-0 min-w-0 border-0 p-0"
              disabled={disabled}
              aria-describedby={f.multi ? hintId : undefined}
              onChange={(event) =>
                change(
                  i,
                  [...event.currentTarget.querySelectorAll<HTMLInputElement>("input:checked")]
                    .map((input) => input.value)
                    .join("\n"),
                )
              }
            >
              <legend class="mb-1 p-0 text-sm font-medium">{f.label}</legend>
              {f.multi && (
                <p id={hintId} class={`m-0 ${hint}`}>
                  {t.submit.pickSeveral}
                </p>
              )}
              {f.options.map((option) => (
                <label key={option} class="flex items-start gap-2 py-2">
                  <input
                    type={f.multi ? "checkbox" : "radio"}
                    name={key}
                    value={option}
                    required={!f.multi}
                    class="mt-0.5 size-4 flex-none accent-primary"
                  />
                  <span class="min-w-0 wrap-anywhere">{option}</span>
                </label>
              ))}
            </fieldset>
          );
        }
        const value = values[i];
        const problem = fieldProblem(value);
        const hintId = f.kind === "text" ? `${key}-hint` : "";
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
                aria-describedby={problem ? `${key}-error ${hintId}` : hintId}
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
            {hintId && (
              <p id={hintId} class={`m-0 ${hint}`}>
                {t.secret.hint(MAX_TEXT_LENGTH)}
              </p>
            )}
            {/* Always rendered so the problem is announced; a text's count stays outside the
                status so each key isn't read out. */}
            <p id={`${key}-error`} class={problem ? fieldError : "sr-only"}>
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
        <p class={fieldError} role="alert">
          {tooBig === "tooBig" ? t.submit.tooBig : t.send.fileError.groupTooBig}
        </p>
      )}
    </div>
  );
}

/** A lone file field: a drop box, and the file once one is chosen. */
export function FileBox({
  id,
  label,
  file,
  locked,
  error,
  onChange,
}: {
  /** The page's element ID for `name`. */
  id: (name: string) => string;
  label: string;
  file: FileSource | undefined;
  locked: boolean;
  error: keyof Messages["send"]["fileError"] | "";
  onChange(event: Event): void;
}) {
  const { t, lang } = useI18n();
  return (
    <div class="my-8">
      <Label htmlFor={id("file")}>{label}</Label>
      <FileDrop
        id={id("file")}
        action={t.send.chooseFile}
        input={locked ? undefined : { required: true, onChange }}
        errorId={error ? id("file-error") : undefined}
        chosen={
          file && (
            <div class="flex items-center gap-3 px-4 py-4">
              <FileRow file={file} />
              {!locked && (
                <span class="font-medium underline underline-offset-4">{t.send.change}</span>
              )}
            </div>
          )
        }
        class="mt-2"
      />
      <p class="sr-only" role="status">
        {file && t.send.fileChosen(file.name, formatBytes(file.size, lang))}
      </p>
      {error && (
        <p id={id("file-error")} class={`mt-2 ${fieldError}`}>
          {t.send.fileError[error]}
        </p>
      )}
    </div>
  );
}
