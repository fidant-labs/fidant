// The dashed boxes that add something: FileDrop takes a file, by a click or a drop, on the send and
// submit pages, and AddButton is a button, on the send and request pages.

import type { ComponentChildren, ComponentProps } from "preact";
import { useI18n } from "../i18n/I18n.tsx";
import { cn } from "../lib/cn.ts";
import { Icon } from "./icons.tsx";

/** The icon and words of a box: a large one, or `compact`, with the icon beside the words. */
const addFace = (compact: boolean | undefined) =>
  `flex items-center justify-center text-center ${compact ? "gap-2 p-2" : "flex-col gap-3 px-4 py-10 sm:py-14 lg:py-20"}`;

/** The edge, fill and focus ring of a box, which shows the ring with `outline-3`. */
const addBox =
  "min-h-14 rounded-xl border-2 border-border bg-card outline-offset-2 outline-primary transition-colors";

/** The edge while the box waits for something. In dark mode the page's own border colour is too faint on it. */
const dashed = "border-dashed dark:border-input";

function AddIcon({
  name,
  compact,
}: {
  name: "file" | "key" | "plus";
  compact: boolean | undefined;
}) {
  return (
    <span
      class={`grid place-items-center text-foreground ${compact ? "" : "size-14 rounded-xl bg-muted"}`}
    >
      <Icon name={name} class={compact ? "size-5" : "size-7"} />
    </span>
  );
}

export function AddButton({
  icon,
  compact,
  class: extra,
  children,
  ...props
}: Omit<ComponentProps<"button">, "class" | "className" | "icon" | "type"> & {
  icon: "key" | "plus";
  /** A row's height instead of the large box. */
  compact?: boolean;
  class?: string;
}) {
  return (
    <button
      {...props}
      type="button"
      class={cn(
        addFace(compact),
        addBox,
        dashed,
        "not-disabled:hover:border-foreground/40 dark:not-disabled:hover:border-foreground/70 not-disabled:hover:bg-muted/40 focus-visible:outline-3 disabled:cursor-not-allowed disabled:opacity-50",
        extra,
      )}
    >
      <AddIcon name={icon} compact={compact} />
      <strong class="text-foreground">{children}</strong>
    </button>
  );
}

export function FileDrop({
  id,
  action,
  input,
  errorId,
  chosen,
  compact,
  class: className,
  children,
}: {
  /** The input's. */
  id: string;
  /** What a click does, in bold before "or drop here". */
  action: string;
  /** Undefined takes the input away and leaves the box as it is; a disabled one stays and dims it. */
  input:
    | {
        multiple?: boolean;
        required?: boolean;
        disabled?: boolean;
        onClick?(event: MouseEvent): void;
        onDrop?(): void;
        onChange(event: Event): void;
      }
    | undefined;
  /** The id of the error on the page about the file, while there is one. */
  errorId: string | undefined;
  /** The chosen file, in place of the words. */
  chosen?: ComponentChildren;
  /** A row's height instead of the large box. */
  compact?: boolean;
  class?: string;
  /** Under the words, in the box. */
  children?: ComponentChildren;
}) {
  const { t } = useI18n();
  return (
    <div
      class={cn(
        "relative flex flex-col justify-center",
        addBox,
        chosen ? "border-solid" : dashed,
        input &&
          (input.disabled
            ? "opacity-50"
            : "focus-within:outline-3 hover:border-foreground/40 dark:hover:border-foreground/70 hover:bg-muted/40"),
        className,
      )}
    >
      {input && (
        // Over the whole box, so it takes every click and drop.
        <input
          id={id}
          type="file"
          {...input}
          class="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          aria-invalid={errorId ? "true" : "false"}
          aria-describedby={errorId}
        />
      )}
      {chosen || (
        <label for={id} class={`${addFace(compact)} text-muted-foreground`}>
          <AddIcon name="file" compact={compact} />
          <span>
            <strong class="text-foreground">{action}</strong> {t.send.orDrop}
          </span>
        </label>
      )}
      {children}
    </div>
  );
}
