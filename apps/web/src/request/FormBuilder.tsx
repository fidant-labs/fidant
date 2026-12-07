// Step 1 of the Request a file page (decision 0107): the form the request asks for, made of labelled
// fields. A large + offers File and Text; each added field needs a label and can be removed. Create
// link hands the fields to the page, which makes the request; from then on the form is locked and
// shown as a list. MAX_FIELDS is 1 for now, so + turns off once a field is there.

import {
  type Field,
  type FieldKind,
  isLabel,
  MAX_FIELDS,
  MAX_LABEL_LENGTH,
} from "@fidant/transfer/form";
import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { useI18n } from "../i18n/I18n.tsx";
import { field, Icon } from "../ui.tsx";

const caption = "m-0 text-[0.9rem] text-muted-foreground";

/** Why a label can't go, or "" when it can. */
function labelProblem(label: string): "missing" | "unsafe" | "" {
  const trimmed = label.trim();
  return !trimmed ? "missing" : isLabel(trimmed) ? "" : "unsafe";
}

export function FormBuilder({
  locked,
  onCreate,
}: {
  /** The fields of the request once it is made: the form shows them and can't change. */
  locked: readonly Field[] | undefined;
  onCreate(fields: Field[]): void;
}) {
  const { t } = useI18n();
  const a = t.request.form;
  const id = useId();
  const [items, setItems] = useState<{ kind: FieldKind; label: string; touched: boolean }[]>([]);
  const [open, setOpen] = useState(false);
  // Where focus goes once a field is added or removed: the new field's label, or + in place of
  // the Remove button that is gone. Before paint, since the button that was pressed has just been
  // hidden or removed under the keyboard focus, and + is only enabled by this render.
  const focusNext = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (focusNext.current) {
      document.getElementById(focusNext.current)?.focus();
      focusNext.current = undefined;
    }
  }, [items.length]);

  if (locked) {
    return (
      <ul class="m-0 flex list-none flex-col gap-2 p-0">
        {locked.map((f, i) => (
          <li key={i} class="wrap-anywhere">
            <span class="text-muted-foreground">{a.kinds[f.kind]}:</span> {f.label}
          </li>
        ))}
      </ul>
    );
  }

  const full = items.length >= MAX_FIELDS;
  const ready = items.length > 0 && items.every((item) => labelProblem(item.label) === "");
  const add = (kind: FieldKind) => {
    focusNext.current = `${id}-label-${items.length}`;
    setOpen(false);
    setItems((list) =>
      list.length < MAX_FIELDS ? [...list, { kind, label: "", touched: false }] : list,
    );
  };
  const update = (index: number, change: Partial<(typeof items)[number]>) =>
    setItems((list) => list.map((item, i) => (i === index ? { ...item, ...change } : item)));
  const remove = (index: number) => {
    focusNext.current = `${id}-add`;
    setItems((list) => list.filter((_, i) => i !== index));
  };

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) {
          onCreate(items.map((item) => ({ kind: item.kind, label: item.label.trim() })));
        }
      }}
    >
      <p class={`mt-0 mb-4 ${caption}`}>{a.hint}</p>
      {items.map((item, i) => {
        const problem = labelProblem(item.label);
        // "Missing" waits until the field was left; a refused character shows as it's typed.
        const shown =
          problem === "unsafe" || (problem === "missing" && item.touched) ? problem : "";
        return (
          <fieldset key={i} class="mb-4 rounded-2xl border-2 border-border bg-card p-4">
            <legend class="px-1 font-semibold">{a.kinds[item.kind]}</legend>
            <div class={field}>
              <Label htmlFor={`${id}-label-${i}`}>{a.label}</Label>
              <p id={`${id}-label-hint-${i}`} class={caption}>
                {a.labelHint[item.kind]}
              </p>
              <Input
                id={`${id}-label-${i}`}
                type="text"
                autoComplete="off"
                required
                maxLength={MAX_LABEL_LENGTH}
                value={item.label}
                onInput={(event) => update(i, { label: event.currentTarget.value })}
                onBlur={() => update(i, { touched: true })}
                aria-invalid={shown ? "true" : "false"}
                aria-describedby={
                  shown ? `${id}-label-hint-${i} ${id}-label-error-${i}` : `${id}-label-hint-${i}`
                }
              />
              {shown && (
                <p id={`${id}-label-error-${i}`} class="m-0 text-destructive">
                  {a.labelError[shown]}
                </p>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => remove(i)}
            >
              {a.remove}
            </Button>
          </fieldset>
        );
      })}
      <Button
        id={`${id}-add`}
        type="button"
        variant="outline"
        className="h-16 w-full gap-2 rounded-2xl border-2 border-dashed text-base"
        disabled={full}
        aria-expanded={open && !full ? "true" : "false"}
        aria-controls={`${id}-kinds`}
        aria-describedby={full ? `${id}-full` : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="plus" class="size-6" />
        {a.add}
      </Button>
      {full && (
        <p id={`${id}-full`} class={`mt-2 ${caption}`}>
          {a.full}
        </p>
      )}
      <div id={`${id}-kinds`} hidden={!open || full} class="mt-3 flex flex-wrap gap-3">
        <Button type="button" variant="secondary" size="lg" onClick={() => add("file")}>
          {a.kinds.file}
        </Button>
        <Button type="button" variant="secondary" size="lg" onClick={() => add("text")}>
          {a.kinds.text}
        </Button>
      </div>
      <Button
        type="submit"
        size="lg"
        className="mt-6"
        disabled={!ready}
        aria-describedby={ready ? undefined : `${id}-why`}
      >
        {a.create}
      </Button>
      {!ready && (
        <p id={`${id}-why`} class={`mt-2 ${caption}`}>
          {items.length === 0 ? a.needField : a.needLabel}
        </p>
      )}
    </form>
  );
}
