import type { JSX } from "preact";

/** Attributes of an element `E`, with `class` as plain text that the component adds to its own. */
export type Props<Tag extends keyof JSX.IntrinsicElements> = Omit<
  JSX.IntrinsicElements[Tag],
  "class"
> & {
  class?: string | undefined;
};

export const join = (base: string, extra: string | undefined) =>
  extra ? `${base} ${extra}` : base;
