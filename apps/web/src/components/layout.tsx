// The page's column, and the steps set off in it.

import type { ComponentChildren } from "preact";
import { join, type Props } from "./props.ts";

/** Page content. The sticky header lies over its top padding, so the content starts under the header. */
export function Page({
  children,
  tall,
  full,
  banner,
}: {
  children: ComponentChildren;
  /** At least a screen high, so only the top of the footer shows. */
  tall?: boolean;
  /** At least a full screen high, so the footer starts below the first screen. */
  full?: boolean;
  /** A full-width bar just below the header, outside the page's column. */
  banner?: ComponentChildren;
}) {
  return (
    <>
      {banner}
      <main
        class={`mx-auto px-4 pt-24 pb-16 max-w-xl ${full ? "min-h-dvh" : tall ? "min-h-[calc(100dvh-4.5rem)]" : ""}`}
      >
        {children}
      </main>
    </>
  );
}

/**
 * A step after the first on the send, request and submit pages, set off by a line. `last`: the
 * last step shown, tall enough to the page's end that a glide always brings its top to its scroll margin.
 */
export function StepSection({
  last,
  class: extra,
  ...props
}: Props<"section"> & { last?: boolean }) {
  return (
    <section
      {...props}
      class={join(
        `mt-12 scroll-mt-16 border-t border-border pt-8 ${last ? "min-h-[calc(100dvh-4rem)]" : ""}`,
        extra,
      )}
    />
  );
}
