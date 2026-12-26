// The pieces of the receive page that more than one step uses.

import type { ComponentChildren } from "preact";
import { Card, CardContent } from "#components/ui/card";
import { join, type Props } from "../../components/props.ts";
import type { HeadingTag } from "./view.ts";

/** A step's heading. An h2 is a line of the request's card (FID-775), so it has the card's look, not a page heading's. */
export function Heading({
  level: Tag,
  class: extra,
  ...props
}: Props<"h2"> & { level: HeadingTag }) {
  return (
    <Tag
      {...props}
      class={join(
        Tag === "h2" ? "mt-3 mb-0 text-[1.05rem] font-semibold wrap-anywhere" : "",
        extra,
      )}
    />
  );
}

/** The box the file sits in, as on the send page. `inCard`: in a request's card, which is the box already. */
export function ReceiveBox({
  inCard,
  children,
  "aria-hidden": hidden,
}: {
  inCard?: boolean;
  children: ComponentChildren;
  "aria-hidden"?: "true";
}) {
  return inCard ? (
    <div class="mt-3 flex flex-col gap-4">{children}</div>
  ) : (
    <Card aria-hidden={hidden} size="lg" className="my-6">
      <CardContent>
        <div class="flex flex-col gap-4">{children}</div>
      </CardContent>
    </Card>
  );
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
