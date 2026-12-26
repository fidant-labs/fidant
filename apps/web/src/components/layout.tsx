// The page's column, and the sections set off in it: a step's, and a text page's.

import type { ComponentChildren } from "preact";
import { join, type Props } from "./props.ts";

/** Page content. The sticky header lies over its top padding, so the content starts under the header. */
export function Page({
  children,
  tall,
  full,
  banner,
  column = "max-w-xl pb-16",
}: {
  children: ComponentChildren;
  /** At least a screen high, so only the top of the footer shows. */
  tall?: boolean;
  /** At least a full screen high, so the footer starts below the first screen. */
  full?: boolean;
  /** A full-width bar just below the header, outside the page's column. */
  banner?: ComponentChildren;
  /** The column's width, bottom padding and layout, in place of the narrow text column. */
  column?: string;
}) {
  return (
    <>
      {banner}
      <main
        class={`mx-auto px-4 pt-24 ${column} ${full ? "min-h-dvh" : tall ? "min-h-[calc(100dvh-4.5rem)]" : ""}`}
      >
        {children}
      </main>
    </>
  );
}

/**
 * A step after the first on the send, request and submit pages, set off by a line. `last`: the
 * last step shown, tall enough to the page's end that a glide always brings its top to its scroll margin.
 * `active`: the open step, where the menu's link to the send or request page scrolls (App). The
 * request page's step 3 opens once the requester has seen it, so a new link doesn't pull them past step 2.
 */
export function StepSection({
  last,
  active,
  class: extra,
  ...props
}: Props<"section"> & { last?: boolean; active?: boolean }) {
  return (
    <section
      {...props}
      data-step={active ? "" : undefined}
      class={join(
        `mt-12 scroll-mt-16 border-t border-border pt-8 ${last ? "min-h-[calc(100dvh-4rem)]" : ""}`,
        extra,
      )}
    />
  );
}

/** A titled part of a text page: the privacy page, the info pages and the Slack and CLI docs. */
export function TextSection({
  headingId,
  heading,
  class: extra,
  children,
  ...props
}: Props<"section"> & { headingId: string; heading: ComponentChildren }) {
  return (
    <section {...props} class={join("mt-10", extra)} aria-labelledby={headingId}>
      <h2 class="mb-3 text-[1.25rem] font-bold" id={headingId}>
        {heading}
      </h2>
      {children}
    </section>
  );
}
