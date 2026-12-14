// Headings below a page's h1.

import { join, type Props } from "./props.ts";

/** The heading of a `StepSection`. */
export function StepTitle({ class: extra, ...props }: Props<"h2">) {
  return <h2 {...props} class={join("m-0 text-[1.75rem] font-bold", extra)} />;
}

/** A step's heading where it sits under a page's own h1: a size below the h1. */
export function SubHeading({
  level: Tag,
  class: extra,
  ...props
}: Props<"h2"> & { level: "h2" | "h3" }) {
  return (
    <Tag
      {...props}
      class={join("mt-0 mb-2 text-xl leading-tight font-bold wrap-anywhere", extra)}
    />
  );
}

/** A section's heading on the landing and app pages, in the display face. */
export function SectionTitle({ class: extra, ...props }: Props<"h2">) {
  return (
    <h2
      {...props}
      class={join("font-display-title m-0 mb-6 text-[1.75rem] sm:text-[2.1rem]", extra)}
    />
  );
}
