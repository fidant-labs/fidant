// Text blocks: a page's lede, hints and errors under fields, the line over a step's heading, and what went wrong.

import { SubHeading } from "./headings.tsx";
import { Icon } from "./icons.tsx";
import { join, type Props } from "./props.ts";

/** The paragraph under a page's or a step's heading. */
export function Lede({ class: extra, ...props }: Props<"p">) {
  return <p {...props} class={join("mt-2 mb-6 text-[1.05rem] text-muted-foreground", extra)} />;
}

/** Small muted text: a field's hint, or a note on the page. `error`: the note says what went wrong, in red. */
export function Hint({ error, class: extra, ...props }: Props<"p"> & { error?: boolean }) {
  return (
    <p
      {...props}
      class={join(error ? "text-destructive" : "text-[0.9rem] text-muted-foreground", extra)}
    />
  );
}

/**
 * What is wrong with a field, under it. For a live region that stays rendered while idle, pass
 * `when={false}` and `otherwise`: then only the `otherwise` classes apply, without the error style.
 */
export function FieldError({
  class: extra,
  when = true,
  otherwise,
  ...props
}: Props<"p"> & { when?: boolean | undefined; otherwise?: string | undefined }) {
  return <p {...props} class={when ? join("m-0 text-destructive", extra) : otherwise} />;
}

/**
 * The "Step 1 of 2" line over a step's heading, on the send, request and submit pages, and the
 * line with the sender's name over the receive page's heading.
 */
export function StepLabel({ class: extra, ...props }: Props<"p">) {
  return (
    <p
      {...props}
      class={join("m-0 mb-1 text-[0.85rem] font-medium text-muted-foreground", extra)}
    />
  );
}

/**
 * What went wrong, as the step's heading with a body under it. Announced at once (role="alert"),
 * and the red stays on the icon, so the heading and body read as calmly as any other step.
 */
export function Problem({
  title,
  body,
  heading = "h1",
  quiet = false,
  neutral = false,
}: {
  title: string;
  body: string;
  /** No alert, so a screen reader doesn't read a change of the words. */
  quiet?: boolean;
  /** A grey icon, once what went wrong is over. */
  neutral?: boolean;
  /** h2 where the problem sits under another page's h1, as the receive page does on the Request a file page. */
  heading?: "h1" | "h2";
}) {
  return (
    <div role={quiet ? undefined : "alert"} class="mb-6">
      <span
        class={join(
          "mb-4 inline-flex size-11 items-center justify-center rounded-full",
          neutral ? "bg-muted text-muted-foreground" : "bg-destructive/10 text-destructive",
        )}
      >
        <Icon name="alert" class="size-5" />
      </span>
      {/* The page heading: the receive page moves focus to it after each step. */}
      {heading === "h2" ? <SubHeading level="h2">{title}</SubHeading> : <h1>{title}</h1>}
      <Lede class="mb-0">{body}</Lede>
    </div>
  );
}
