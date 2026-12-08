// Step 1 of the Request a file page (decision 0107): the form the request asks for, made of labelled
// fields. Two large + buttons add a File or a Text field; each needs a label and can be removed. The
// page gets the fields, in the order shown, and why they can't go yet; its step 2 picks who submits
// for each link, One person or A group (decision 0108), and its first Add link locks the form
// (decision 0112). From then on the form looks the same, with every control off. The arrow buttons
// reorder the fields. The + buttons turn off at MAX_FIELDS fields. A group takes text fields only,
// so it offers only + Text, and step 2's Add link for a group stays off while a file field is in it.

import {
  type Field,
  type Form,
  isLabel,
  MAX_FIELDS,
  MAX_LABEL_LENGTH,
} from "@fidant/transfer/form";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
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

/** A state the dev panel puts step 1 in: these fields, already labelled, and left once if touched. */
export type BuilderPreview = {
  fields: Field[];
  touched?: boolean;
  /** Continue was pressed, so step 2 shows, with this pick of who submits. */
  continued?: boolean;
  group?: boolean;
};

/** The fields as they would go, and why step 2's Add link can't make them a request yet, or "". */
export type Draft = { fields: Field[]; why: "" | "needField" | "groupFile" | "needLabel" };

export function FormBuilder({
  locked,
  group,
  onChange,
  preview,
}: {
  preview?: BuilderPreview | undefined;
  /** The form of the request once it is made: the form shows it and can't change. */
  locked: Form | undefined;
  /** Who submits, picked in step 2: a group takes text fields only (decision 0108). */
  group: boolean;
  onChange(draft: Draft): void;
}) {
  const { t } = useI18n();
  const a = t.request.form;
  const id = useId();
  const [items, setItems] = useState<
    { key: number; kind: "file" | "text"; label: string; touched: boolean }[]
  >([]);
  // Each field keeps its key, and the element IDs made from it, when the fields move.
  const nextKey = useRef(0);
  // Where focus goes once a field is added, removed or moved: the new field's label, + Text in place of
  // the Remove button that is gone, or the moved field's move button, its other one when the
  // pressed one turned off at an end. Before paint, since the button that was pressed has just
  // been hidden, removed or disabled under the keyboard focus, and + is only enabled by this render.
  const focusNext = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (preview) {
      setItems(
        // ponytail: the builder makes no choice fields yet (FID-749's builder commit adds them).
        preview.fields.flatMap((f) =>
          f.kind === "choice"
            ? []
            : [
                {
                  key: nextKey.current++,
                  kind: f.kind,
                  label: f.label,
                  touched: !!preview.touched,
                },
              ],
        ),
      );
    }
  }, [preview]);
  useLayoutEffect(() => {
    if (focusNext.current) {
      document.getElementById(focusNext.current)?.focus();
      focusNext.current = undefined;
    }
  }, [items]);
  const hasFile = group && items.some((item) => item.kind === "file");
  const why =
    items.length === 0
      ? "needField"
      : hasFile
        ? "groupFile"
        : items.every((item) => labelProblem(item.label) === "")
          ? ""
          : "needLabel";
  useEffect(
    () =>
      onChange({
        fields: items.map((item) => ({ kind: item.kind, label: item.label.trim() })),
        why,
      }),
    [items, why],
  );

  // A made request keeps step 1 as it was, with every control off (FID-775); a dev panel state
  // that starts there has no items of its own, so it shows the request's fields.
  const off = locked !== undefined;
  const rows =
    locked && items.length === 0
      ? locked.fields.map((f, i) => ({ key: -1 - i, ...f, touched: false }))
      : items;
  const full = items.length >= MAX_FIELDS;
  const add = (kind: "file" | "text") => {
    const key = nextKey.current++;
    focusNext.current = `${id}-label-${key}`;
    setItems((list) =>
      list.length < MAX_FIELDS ? [...list, { key, kind, label: "", touched: false }] : list,
    );
  };
  const update = (index: number, change: Partial<(typeof items)[number]>) =>
    setItems((list) => list.map((item, i) => (i === index ? { ...item, ...change } : item)));
  const remove = (index: number) => {
    focusNext.current = `${id}-add-text`;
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
    <>
      {rows.map((item, i) => {
        const problem = off ? "" : labelProblem(item.label);
        // "Missing" waits until the field was left; a refused character shows as it's typed.
        const shown =
          problem === "unsafe" || (problem === "missing" && item.touched) ? problem : "";
        return (
          <fieldset key={item.key} class="mb-3 rounded-2xl border-2 border-border bg-card p-4 pt-2">
            <legend class="flex items-center gap-2 px-1 font-semibold">
              <Icon name={item.kind === "file" ? "file" : "tag"} class="size-4" />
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
                  onInput={(event) => update(i, { label: event.currentTarget.value })}
                  onBlur={() => update(i, { touched: true })}
                  placeholder={a.placeholder[item.kind]}
                  aria-invalid={shown ? "true" : "false"}
                  aria-describedby={shown ? `${id}-label-error-${item.key}` : undefined}
                />
                <Button
                  id={`${id}-up-${item.key}`}
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={off || i === 0}
                  aria-label={a.moveUp(i + 1)}
                  onClick={() => move(i, -1)}
                >
                  <Icon name="up" />
                </Button>
                <Button
                  id={`${id}-down-${item.key}`}
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={off || i === rows.length - 1}
                  aria-label={a.moveDown(i + 1)}
                  onClick={() => move(i, 1)}
                >
                  <Icon name="down" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={a.remove(i + 1)}
                  disabled={off}
                  onClick={() => remove(i)}
                >
                  <Icon name="x" />
                </Button>
              </div>
              {shown && (
                <p id={`${id}-label-error-${item.key}`} class="m-0 text-destructive">
                  {a.labelError[shown]}
                </p>
              )}
            </div>
          </fieldset>
        );
      })}
      <div class="flex gap-3">
        {(["file", "text"] as const).map(
          (kind) =>
            // A group takes texts only (decision 0108).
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
