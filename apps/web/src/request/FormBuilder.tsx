// Step 1 of the Request a file page (decision 0107): the form the request asks for, made of labelled
// fields. Three large + buttons add a File, a Text or a Choice field; each needs a label and can be
// removed. A choice field (decision 0115) has a list of options, one input each, which Add option
// grows and each option's buttons move or remove, and a checkbox that lets the sender pick several.
// The page gets the fields, in the order shown, and why they can't go yet; its step 2 picks who
// submits for each link, One person or A group (decision 0108), and its first Add link locks the
// form (decision 0112). From then on the form looks the same, with every control off. The arrow
// buttons reorder the fields. The + buttons turn off at MAX_FIELDS fields, and Add option at
// MAX_OPTIONS options. A group takes no file fields, so it offers only + Text and + Choice, and
// step 2's Add link for a group stays off while a file field is in it.

import {
  type Field,
  type FieldKind,
  type Form,
  isLabel,
  MAX_FIELDS,
  MAX_LABEL_LENGTH,
  MAX_OPTIONS,
} from "@fidant/transfer/form";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { useI18n } from "../i18n/I18n.tsx";
import { field, Icon } from "../ui.tsx";
import { formWhy, type Why } from "./form-why.ts";

const caption = "m-0 text-[0.9rem] text-muted-foreground";

/** Why a label can't go, or "" when it can. */
function labelProblem(label: string): "missing" | "unsafe" | "" {
  const trimmed = label.trim();
  return !trimmed ? "missing" : isLabel(trimmed) ? "" : "unsafe";
}

type Option = { key: number; text: string };
type Item = {
  key: number;
  kind: FieldKind;
  label: string;
  touched: boolean;
  /** A choice field's: whether the sender may pick several, and its options. */
  multi: boolean;
  options: Option[];
};

/** Why the option at `index` can't go, shown as it's typed: an empty one waits for step 2's reason. */
function optionProblem(options: Option[], index: number): "unsafe" | "same" | "" {
  const text = options[index]?.text.trim() ?? "";
  return !text
    ? ""
    : !isLabel(text)
      ? "unsafe"
      : options.slice(0, index).some((o) => o.text.trim() === text)
        ? "same"
        : "";
}

/** `list` with the entry at `index` and the one `by` away swapped. */
function swap<T>(list: T[], index: number, by: number): T[] {
  return list.map(
    (x, i) => (i === index ? list[index + by] : i === index + by ? list[index] : x) as T,
  );
}

/**
 * The move button that keeps focus once the entry at `index` of `count` moves `by`: the pressed
 * one, or its other one when the pressed one turned off at an end.
 */
function keptButton(index: number, by: -1 | 1, count: number): "up" | "down" {
  const to = index + by;
  return by < 0 ? (to === 0 ? "down" : "up") : to === count - 1 ? "up" : "down";
}

/** A state the dev panel puts step 1 in: these fields, already labelled, and left once if touched. */
export type BuilderPreview = {
  fields: Field[];
  touched?: boolean;
  /** Continue was pressed, so step 2 shows, with this pick of who submits. */
  continued?: boolean;
  group?: boolean;
};

/** The fields as they would go, and why step 2's Add link can't make them a request yet, or "". */
export type Draft = { fields: Field[]; why: Why };

export function FormBuilder({
  locked,
  group,
  onChange,
  preview,
}: {
  preview?: BuilderPreview | undefined;
  /** The form of the request once it is made: the form shows it and can't change. */
  locked: Form | undefined;
  /** Who submits, picked in step 2: a group takes no file fields (decision 0108). */
  group: boolean;
  onChange(draft: Draft): void;
}) {
  const { t } = useI18n();
  const a = t.request.form;
  const id = useId();
  const [items, setItems] = useState<Item[]>([]);
  // Each field and option keeps its key, and the element IDs made from it, when they move. One
  // counter for both, so a field's and an option's move buttons never share an ID.
  const nextKey = useRef(0);
  const toItem = (f: Field, touched: boolean): Item => ({
    key: nextKey.current++,
    kind: f.kind,
    label: f.label,
    touched,
    multi: f.kind === "choice" && f.multi,
    options: f.kind === "choice" ? f.options.map((text) => ({ key: nextKey.current++, text })) : [],
  });
  // Where focus goes once a field or option is added, removed or moved: the new field's label or
  // option's input, + Text or the field's Add option in place of the Remove button that is gone, or
  // the moved one's move button, its other one when the pressed one turned off at an end. Before
  // paint, since the button that was pressed has just been hidden, removed or disabled under the
  // keyboard focus, and + is only enabled by this render.
  const focusNext = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (preview) {
      setItems(preview.fields.map((f) => toItem(f, !!preview.touched)));
    }
  }, [preview]);
  useLayoutEffect(() => {
    if (focusNext.current) {
      document.getElementById(focusNext.current)?.focus();
      focusNext.current = undefined;
    }
  }, [items]);
  const fields: Field[] = items.map((item) =>
    item.kind === "choice"
      ? {
          kind: "choice",
          label: item.label.trim(),
          multi: item.multi,
          options: item.options.map((o) => o.text.trim()),
        }
      : { kind: item.kind, label: item.label.trim() },
  );
  const why = formWhy(fields, group);
  useEffect(() => onChange({ fields, why }), [items, why]);

  // A made request keeps step 1 as it was, with every control off (FID-775); a dev panel state
  // that starts there has no items of its own, so it shows the request's fields.
  const off = locked !== undefined;
  const lockedRows = useMemo(() => locked?.fields.map((f) => toItem(f, false)), [locked?.fields]);
  const rows = lockedRows && items.length === 0 ? lockedRows : items;
  const full = items.length >= MAX_FIELDS;
  const add = (kind: FieldKind) => {
    const key = nextKey.current++;
    focusNext.current = `${id}-label-${key}`;
    const options =
      kind === "choice" ? [0, 1].map(() => ({ key: nextKey.current++, text: "" })) : [];
    setItems((list) =>
      list.length < MAX_FIELDS
        ? [...list, { key, kind, label: "", touched: false, multi: false, options }]
        : list,
    );
  };
  const update = (index: number, change: (item: Item) => Partial<Item>) =>
    setItems((list) => list.map((item, i) => (i === index ? { ...item, ...change(item) } : item)));
  const remove = (index: number) => {
    focusNext.current = `${id}-add-text`;
    setItems((list) => list.filter((_, i) => i !== index));
  };
  const move = (index: number, by: -1 | 1) => {
    focusNext.current = `${id}-${keptButton(index, by, items.length)}-${items[index]?.key}`;
    setItems((list) => swap(list, index, by));
  };
  const setOptions = (index: number, change: (options: Option[]) => Option[]) =>
    update(index, (item) => ({ options: change(item.options) }));

  /** A field's or an option's Move up, Move down and Remove buttons, with these accessible names. */
  const buttons = (
    key: number,
    index: number,
    count: number,
    names: { up: string; down: string; remove: string },
    onMove: (by: -1 | 1) => void,
    onRemove: () => void,
  ) => (
    <>
      <Button
        id={`${id}-up-${key}`}
        type="button"
        variant="ghost"
        size="icon"
        disabled={off || index === 0}
        aria-label={names.up}
        onClick={() => onMove(-1)}
      >
        <Icon name="up" />
      </Button>
      <Button
        id={`${id}-down-${key}`}
        type="button"
        variant="ghost"
        size="icon"
        disabled={off || index === count - 1}
        aria-label={names.down}
        onClick={() => onMove(1)}
      >
        <Icon name="down" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={names.remove}
        disabled={off}
        onClick={onRemove}
      >
        <Icon name="x" />
      </Button>
    </>
  );

  return (
    <>
      {rows.map((item, i) => {
        const problem = off ? "" : labelProblem(item.label);
        // "Missing" waits until the field was left; a refused character shows as it's typed.
        const shown =
          problem === "unsafe" || (problem === "missing" && item.touched) ? problem : "";
        const optionsFull = item.options.length >= MAX_OPTIONS;
        return (
          <fieldset key={item.key} class="mb-3 rounded-2xl border-2 border-border bg-card p-4 pt-2">
            <legend class="flex items-center gap-2 px-1 font-semibold">
              <Icon
                name={item.kind === "file" ? "file" : item.kind === "text" ? "tag" : "check"}
                class="size-4"
              />
              {a.kinds[item.kind]}
            </legend>
            <div class={field}>
              <Label htmlFor={`${id}-label-${item.key}`}>{a.label}</Label>
              <div class="flex items-center gap-1">
                <Input
                  id={`${id}-label-${item.key}`}
                  type="text"
                  autoComplete="off"
                  required
                  maxLength={MAX_LABEL_LENGTH}
                  value={item.label}
                  disabled={off}
                  onInput={(event) => {
                    const label = event.currentTarget.value;
                    update(i, () => ({ label }));
                  }}
                  onBlur={() => update(i, () => ({ touched: true }))}
                  placeholder={a.placeholder[item.kind]}
                  aria-invalid={shown ? "true" : "false"}
                  aria-describedby={shown ? `${id}-label-error-${item.key}` : undefined}
                />
                {buttons(
                  item.key,
                  i,
                  rows.length,
                  { up: a.moveUp(i + 1), down: a.moveDown(i + 1), remove: a.remove(i + 1) },
                  (by) => move(i, by),
                  () => remove(i),
                )}
              </div>
              {shown && (
                <p id={`${id}-label-error-${item.key}`} class="m-0 text-destructive">
                  {a.labelError[shown]}
                </p>
              )}
            </div>
            {item.kind === "choice" && (
              <>
                <label class="mt-2 flex items-center gap-2 py-2">
                  <input
                    type="checkbox"
                    class="size-4 accent-primary"
                    checked={item.multi}
                    disabled={off}
                    onChange={(event) => {
                      const multi = event.currentTarget.checked;
                      update(i, () => ({ multi }));
                    }}
                  />
                  {a.several}
                </label>
                <p class="mt-2 mb-1 text-sm font-medium">{a.options}</p>
                {item.options.map((option, j) => {
                  const error = off ? "" : optionProblem(item.options, j);
                  return (
                    <div key={option.key} class="mb-2">
                      <div class="flex items-center gap-1">
                        <Input
                          id={`${id}-option-${option.key}`}
                          type="text"
                          autoComplete="off"
                          required
                          maxLength={MAX_LABEL_LENGTH}
                          value={option.text}
                          disabled={off}
                          aria-label={a.option(j + 1)}
                          onInput={(event) => {
                            const text = event.currentTarget.value;
                            setOptions(i, (list) =>
                              list.map((o, k) => (k === j ? { ...o, text } : o)),
                            );
                          }}
                          aria-invalid={error ? "true" : "false"}
                          aria-describedby={error ? `${id}-option-error-${option.key}` : undefined}
                        />
                        {buttons(
                          option.key,
                          j,
                          item.options.length,
                          {
                            up: a.moveOptionUp(j + 1),
                            down: a.moveOptionDown(j + 1),
                            remove: a.removeOption(j + 1),
                          },
                          (by) => {
                            focusNext.current = `${id}-${keptButton(j, by, item.options.length)}-${option.key}`;
                            setOptions(i, (list) => swap(list, j, by));
                          },
                          () => {
                            focusNext.current = `${id}-add-option-${item.key}`;
                            setOptions(i, (list) => list.filter((_, k) => k !== j));
                          },
                        )}
                      </div>
                      {error && (
                        <p id={`${id}-option-error-${option.key}`} class="m-0 text-destructive">
                          {a.optionError[error]}
                        </p>
                      )}
                    </div>
                  );
                })}
                <Button
                  id={`${id}-add-option-${item.key}`}
                  type="button"
                  variant="outline"
                  className="gap-1.5"
                  disabled={off || optionsFull}
                  aria-describedby={optionsFull ? `${id}-options-full-${item.key}` : undefined}
                  onClick={() => {
                    const key = nextKey.current++;
                    focusNext.current = `${id}-option-${key}`;
                    setOptions(i, (list) =>
                      list.length < MAX_OPTIONS ? [...list, { key, text: "" }] : list,
                    );
                  }}
                >
                  <Icon name="plus" class="size-4" />
                  {a.addOption}
                </Button>
                {optionsFull && (
                  <p id={`${id}-options-full-${item.key}`} class={`mt-2 ${caption}`}>
                    {a.optionsFull}
                  </p>
                )}
              </>
            )}
          </fieldset>
        );
      })}
      <div class="flex flex-wrap gap-3">
        {(["file", "text", "choice"] as const).map(
          (kind) =>
            // A group takes no file fields (decision 0108).
            !(group && kind === "file") && (
              <Button
                key={kind}
                id={`${id}-add-${kind}`}
                type="button"
                variant="outline"
                className="h-14 flex-1 gap-2 rounded-2xl border-2 border-dashed text-base"
                disabled={off || full}
                aria-label={a.add[kind]}
                aria-describedby={full ? `${id}-full` : undefined}
                onClick={() => add(kind)}
              >
                <Icon name="plus" class="size-5" />
                {a.kinds[kind]}
              </Button>
            ),
        )}
      </div>
      {full && (
        <p id={`${id}-full`} class={`mt-2 ${caption}`}>
          {a.full}
        </p>
      )}
    </>
  );
}
