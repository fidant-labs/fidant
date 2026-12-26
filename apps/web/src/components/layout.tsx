// The page's column, and the sections of the text pages in it.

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

/** The dark section that ends the landing page and /apps/slack. Its main button is light on it. */
export function Band(props: Omit<Props<"section">, "class">) {
  return (
    <section
      {...props}
      class="mt-20 rounded-xl bg-foreground px-6 py-10 text-background [--primary-foreground:var(--foreground)] [--primary:var(--background)] sm:px-12 sm:py-14"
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
