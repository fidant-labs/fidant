// The box on the send and submit pages that takes a file, by a click or a drop.

import { cn } from "cn";
import type { ComponentChildren } from "preact";
import { useI18n } from "../i18n/I18n.tsx";
import { Icon } from "./icons.tsx";

export function FileDrop({
  id,
  action,
  input,
  errorId,
  chosen,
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
  class?: string;
  /** Under the words, in the box. */
  children?: ComponentChildren;
}) {
  const { t } = useI18n();
  return (
    <div
      class={cn(
        "relative flex flex-col justify-center rounded-2xl border-2",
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
        <label
          for={id}
          class="flex flex-col items-center gap-3 px-4 py-10 text-center text-muted-foreground sm:py-14 lg:py-20"
        >
          <span class="inline-flex size-14 items-center justify-center rounded-xl bg-muted text-foreground">
            <Icon name="file" class="size-7" />
          </span>
          <span>
            <strong class="text-foreground">{action}</strong> {t.send.orDrop}
          </span>
        </label>
      )}
      {children}
    </div>
  );
}
