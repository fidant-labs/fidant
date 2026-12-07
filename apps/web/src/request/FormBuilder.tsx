// Step 1 of the Request a file page (decision 0107): the form the request asks for, made of labelled
// fields. A large + offers File and Text; each added field needs a label and can be removed. Create
// link hands the fields to the page, in the order shown, which makes the request; from then on the
// form is locked and shown as a list. Move up and Move down reorder the fields. + turns off at
// MAX_FIELDS fields. A radio group picks who submits, One person or A group (decision 0108); a group
// takes text fields only, so its + offers only Text and Create link stays off while a file field is
// in it.

import {
  type Field,
  type FieldKind,
  type Form,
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
  /** The form of the request once it is made: the form shows it and can't change. */
  locked: Form | undefined;
  onCreate(fields: Field[], group: boolean): void;
}) {
  const { t } = useI18n();
  const a = t.request.form;
  const id = useId();
  const [items, setItems] = useState<
    { key: number; kind: FieldKind; label: string; touched: boolean }[]
  >([]);
  // Each field keeps its key, and the element IDs made from it, when the fields move.
  const nextKey = useRef(0);
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState(false);
  // Where focus goes once a field is added, removed or moved: the new field's label, + in place of
  // the Remove button that is gone, or the moved field's move button, its other one when the
  // pressed one turned off at an end. Before paint, since the button that was pressed has just
  // been hidden, removed or disabled under the keyboard focus, and + is only enabled by this render.
  const focusNext = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (focusNext.current) {
      document.getElementById(focusNext.current)?.focus();
      focusNext.current = undefined;
    }
  }, [items]);

  if (locked) {
    return (
      <>
        <p class="mt-0 mb-2">
          <span class="text-muted-foreground">{a.who}:</span> {locked.group ? a.whoGroup : a.whoOne}
        </p>
        <ul class="m-0 flex list-none flex-col gap-2 p-0">
          {locked.fields.map((f, i) => (
            <li key={i} class="wrap-anywhere">
              <span class="text-muted-foreground">{a.kinds[f.kind]}:</span> {f.label}
            </li>
          ))}
        </ul>
      </>
    );
  }

  const full = items.length >= MAX_FIELDS;
  const hasFile = group && items.some((item) => item.kind === "file");
  const ready =
    items.length > 0 && !hasFile && items.every((item) => labelProblem(item.label) === "");
  const add = (kind: FieldKind) => {
    const key = nextKey.current++;
    focusNext.current = `${id}-label-${key}`;
    setOpen(false);
    setItems((list) =>
      list.length < MAX_FIELDS ? [...list, { key, kind, label: "", touched: false }] : list,
    );
  };
  const update = (index: number, change: Partial<(typeof items)[number]>) =>
    setItems((list) => list.map((item, i) => (i === index ? { ...item, ...change } : item)));
  const remove = (index: number) => {
    focusNext.current = `${id}-add`;
    setItems((list) => list.filter((_, i) => i !== index));
  };
  const move = (index: number, by: -1 | 1) => {
    const to = index + by;
    const button = by < 0 ? (to === 0 ? "down" : "up") : to === items.length - 1 ? "up" : "down";
    focusNext.current = `${id}-${button}-${items[index]?.key}`;
    setItems((list) =>
      list.map((item, i) => (i === index ? list[to] : i === to ? list[index] : undefined) ?? item),
    );
  };

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) {
          onCreate(
            items.map((item) => ({ kind: item.kind, label: item.label.trim() })),
            group,
          );
        }
      }}
    >
      <fieldset class="m-0 mb-4 border-0 p-0">
        <legend class="mb-2 p-0 font-semibold">{a.who}</legend>
        <div class="flex flex-wrap gap-x-6">
          {([false, true] as const).map((value) => (
            <label key={String(value)} class="flex items-center gap-2 py-2">
              <input
                type="radio"
                name={`${id}-who`}
                class="size-4 accent-primary"
                checked={group === value}
                onChange={() => setGroup(value)}
              />
              {value ? a.whoGroup : a.whoOne}
            </label>
          ))}
        </div>
      </fieldset>
      <p class={`mt-0 mb-4 ${caption}`}>{a.hint}</p>
      {items.map((item, i) => {
        const problem = labelProblem(item.label);
        // "Missing" waits until the field was left; a refused character shows as it's typed.
        const shown =
          problem === "unsafe" || (problem === "missing" && item.touched) ? problem : "";
        return (
          <fieldset key={item.key} class="mb-4 rounded-2xl border-2 border-border bg-card p-4">
            <legend class="px-1 font-semibold">{a.kinds[item.kind]}</legend>
            <div class={field}>
              <Label htmlFor={`${id}-label-${item.key}`}>{a.label}</Label>
              <p id={`${id}-label-hint-${item.key}`} class={caption}>
                {a.labelHint[item.kind]}
              </p>
              <Input
                id={`${id}-label-${item.key}`}
                type="text"
                autoComplete="off"
                required
                maxLength={MAX_LABEL_LENGTH}
                value={item.label}
                onInput={(event) => update(i, { label: event.currentTarget.value })}
                onBlur={() => update(i, { touched: true })}
                aria-invalid={shown ? "true" : "false"}
                aria-describedby={
                  shown
                    ? `${id}-label-hint-${item.key} ${id}-label-error-${item.key}`
                    : `${id}-label-hint-${item.key}`
                }
              />
              {shown && (
                <p id={`${id}-label-error-${item.key}`} class="m-0 text-destructive">
                  {a.labelError[shown]}
                </p>
              )}
            </div>
            <div class="mt-3 flex flex-wrap gap-2">
              <Button
                id={`${id}-up-${item.key}`}
                type="button"
                variant="outline"
                size="sm"
                disabled={i === 0}
                aria-label={a.moveUp(i + 1)}
                onClick={() => move(i, -1)}
              >
                {a.up}
              </Button>
              <Button
                id={`${id}-down-${item.key}`}
                type="button"
                variant="outline"
                size="sm"
                disabled={i === items.length - 1}
                aria-label={a.moveDown(i + 1)}
                onClick={() => move(i, 1)}
              >
                {a.down}
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => remove(i)}>
                {a.remove}
              </Button>
            </div>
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
        {!group && (
          <Button type="button" variant="secondary" size="lg" onClick={() => add("file")}>
            {a.kinds.file}
          </Button>
        )}
        <Button type="button" variant="secondary" size="lg" onClick={() => add("text")}>
          {a.kinds.text}
        </Button>
      </div>
      {group && <p class={`mt-6 mb-0 ${caption}`}>{a.groupNote}</p>}
      <Button
        type="submit"
        size="lg"
        className="mt-6"
        disabled={!ready}
        aria-describedby={ready ? undefined : `${id}-why`}
      >
        {a.create}
      </Button>
      {/* Always there, so a screen reader announces why Create link turned off, as when A group is picked with a file field in the form. */}
      <p id={`${id}-why`} class={`mt-2 empty:sr-only ${caption}`} role="status">
        {ready ? "" : items.length === 0 ? a.needField : hasFile ? a.groupFile : a.needLabel}
      </p>
    </form>
  );
}
