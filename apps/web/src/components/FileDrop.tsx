// The box on the send and submit pages that takes a file, by a click or a drop.

import { cn } from "cn";
import type { ComponentChildren } from "preact";
import { useI18n } from "../i18n/I18n.tsx";
import { Icon } from "./icons.tsx";

/** The icon and words of a box that adds something: a large one, or `compact`, a button's height with the icon beside the words. */
export const addFace = (compact: boolean | undefined) =>
  `flex items-center justify-center px-4 text-center ${compact ? "gap-2 py-2.5" : "flex-col gap-3 py-10 sm:py-14 lg:py-20"}`;

/** The edge, fill and focus ring of such a box, which shows the ring with `outline-3`. */
export const addBox = (compact: boolean | undefined) =>
  `border-2 border-border bg-card outline-offset-2 outline-primary transition-colors ${compact ? "rounded-lg" : "rounded-2xl"}`;

export function AddIcon({ name, compact }: { name: "file" | "key"; compact: boolean | undefined }) {
  return (
    <span
      class={`grid place-items-center text-foreground ${compact ? "" : "size-14 rounded-xl bg-muted"}`}
    >
      <Icon name={name} class={compact ? "size-5" : "size-7"} />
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
        "relative flex flex-col justify-center",
        addBox(compact),
        chosen ? "border-solid" : "border-dashed",
        input &&
          (input.disabled
            ? "opacity-50"
            : "focus-within:outline-3 hover:border-foreground/40 hover:bg-muted/40"),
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
