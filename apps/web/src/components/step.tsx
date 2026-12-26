// The pieces of a step on the send, request, submit and receive pages.

import { cn } from "cn";
import type { Props } from "./props.ts";

/**
 * A step's main button and any second ones, with a note after them, on one row. The size of its
 * buttons and the space above them are set here, so a page's Button takes no `size` in it.
 */
export function StepActions({
  stack,
  class: extra,
  ...props
}: Props<"div"> & {
  /** On a phone the buttons lie under each other, as wide as the row. */
  stack?: boolean;
}) {
  return (
    <div
      {...props}
      class={cn(
        "mt-6 flex flex-wrap items-center gap-x-3 gap-y-2 first:mt-0 *:[button]:min-h-9",
        stack && "max-sm:flex-col max-sm:items-stretch",
        extra,
      )}
    />
  );
}
