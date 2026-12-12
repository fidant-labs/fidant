// The pieces of the receive page that more than one step uses.

import type { ComponentChildren, JSX } from "preact";
import type { HeadingTag } from "./view.ts";

/** A step's heading. An h2 is a line of the request's card (FID-775), so it has the card's look, not a page heading's. */
export function Heading({
  level: Tag,
  class: extra = "",
  children,
}: {
  level: HeadingTag;
  class?: string;
  children: ComponentChildren;
}) {
  return (
    <Tag
      class={`${Tag === "h2" ? "mt-3 mb-0 text-[1.05rem] font-semibold wrap-anywhere" : ""} ${extra}`}
    >
      {children}
    </Tag>
  );
}

/** The box the file sits in, as on the send page. `inCard`: in a request's card, which is the box already. */
export function FileBox({
  inCard,
  class: extra = "",
  ...props
}: Omit<JSX.IntrinsicElements["div"], "class"> & { inCard?: boolean; class?: string }) {
  const box = inCard ? "mt-3" : "my-6 rounded-2xl border-2 border-border bg-card p-4";
  return <div {...props} class={`${box} flex flex-col gap-4 ${extra}`} />;
}

/**
 * The part of the file's box that changes from step to step: the buttons, the progress, the check.
 * Tall enough for each of them, so the box keeps its height and nothing below it moves. `ruled`:
 * set off by a line from the file's name above it.
 */
export function Stage({ ruled, children }: { ruled: boolean; children: ComponentChildren }) {
  return (
    <div
      class={`flex min-h-24 flex-col justify-center sm:min-h-20 ${ruled ? "border-t border-border pt-4" : ""}`}
    >
      {children}
    </div>
  );
}
