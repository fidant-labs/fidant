// The pieces of a form: a field, a row of fields with its button, and the box a secret is typed in.

import type { JSX } from "preact";
import { join, type Props } from "./props.ts";

/** A label, its control and the lines under it. */
export function FormField({ class: extra, ...props }: Props<"div">) {
  return <div {...props} class={join("flex flex-col gap-2", extra)} />;
}

/** A form's fields and its button on one row, wrapping on a narrow screen. */
export function FormRows({ class: extra, ...props }: Props<"form">) {
  return <form {...props} class={join("flex flex-wrap items-end gap-x-2 gap-y-4", extra)} />;
}

/** The box a secret is typed in: what is typed is never spellchecked, completed, corrected, suggested on or translated. */
export function SecretBox(props: Omit<JSX.IntrinsicElements["textarea"], "class">) {
  return (
    <textarea
      class="field-sizing-content max-h-[66dvh] min-h-[calc(6lh+1rem+2px)] w-full min-w-0 resize-y rounded-lg border border-input bg-transparent px-2.5 py-2 font-mono text-base transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-transparent dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40"
      rows={6}
      spellcheck={false}
      translate={false}
      autocomplete="off"
      writingsuggestions="false"
      // camelCase so Preact sets the attribute; the autocorrect property is a boolean in WebKit and Firefox.
      autoCorrect="off"
      autocapitalize="off"
      {...props}
    />
  );
}
