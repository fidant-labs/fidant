// The box on the send and submit pages that takes a file, by a click or a drop.

import { cn } from "cn";
import type { ComponentChildren } from "preact";
import { useI18n } from "../i18n/I18n.tsx";
import { Icon } from "./icons.tsx";

/** The icon and words of a box that adds something: a large one, or `compact`, a button's height with the icon beside the words. */
export const addFace = (compact: boolean | undefined) =>
  compact
    ? "flex items-center justify-center gap-2 px-4 py-2.5 text-center"
    : "flex flex-col items-center justify-center gap-3 px-4 py-10 text-center sm:py-14 lg:py-20";

export function AddIcon({ name, compact }: { name: "file" | "key"; compact: boolean | undefined }) {
  return compact ? (
    <Icon name={name} class="size-5 flex-none text-foreground" />
  ) : (
    <span class="inline-flex size-14 items-center justify-center rounded-xl bg-muted text-foreground">
      <Icon name={name} class="size-7" />
    </span>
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
    | { multiple?: boolean; required?: boolean; disabled?: boolean; onChange(event: Event): void }
    | undefined;
  /** The id of the error on the page about the file, while there is one. */
  errorId: string | undefined;
  /** The chosen file, in place of the words. */
  chosen?: ComponentChildren;
  /** A button's height instead of the large box. */
  compact?: boolean;
  class?: string;
  /** Under the words, in the box. */
  children?: ComponentChildren;
}) {
  const { t } = useI18n();
  return (
    <div
      class={cn(
        "relative flex flex-col justify-center border-2",
        compact ? "rounded-lg" : "rounded-2xl",
        chosen ? "border-solid" : "border-dashed",
        "border-border bg-card",
        input &&
          (input.disabled
            ? "opacity-50"
            : "transition-colors focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-primary hover:border-foreground/40 hover:bg-muted/40"),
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
