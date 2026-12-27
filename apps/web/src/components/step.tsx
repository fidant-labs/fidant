// The pieces of a step on the send, request, submit and receive pages.

import type { ComponentChildren } from "preact";
import { useI18n } from "../i18n/I18n.tsx";
import { cn } from "../lib/cn.ts";
import type { Props } from "./props.ts";
import { Lede, StepLabel } from "./text.tsx";

/**
 * A step of the send, request and submit pages: "Step 1 of 3", its heading and the lede. The first
 * step's heading is the page's h1; the others are set off by a line. `last`: the last step shown, tall
 * enough to the page's end that a glide always brings its top to its scroll margin. `active`: the
 * open step, where the menu's link to the send or request page scrolls (App). The request page's
 * step 3 opens once the requester has seen it, so a new link doesn't pull them past step 2.
 */
export function Step({
  n,
  of,
  heading,
  headingId,
  headingProps,
  lede,
  last,
  active,
  children,
  id,
}: {
  n: number;
  of: number;
  heading: string;
  headingId: string;
  headingProps?: Pick<Props<"h2">, "ref" | "tabIndex">;
  lede?: string | undefined;
  last?: boolean;
  active?: boolean;
  children: ComponentChildren;
  id?: string;
}) {
  const { t } = useI18n();
  const first = n === 1;
  const Heading = first ? "h1" : "h2";
  return (
    <section
      id={id}
      data-step={active ? "" : undefined}
      class={
        first
          ? undefined
          : `mt-12 scroll-mt-[calc(4rem+var(--lost-room,0rem))] border-t border-border pt-8 ${last ? "min-h-[calc(100dvh-4rem)]" : ""}`
      }
      aria-labelledby={headingId}
    >
      <StepLabel>{t.send.step(n, of)}</StepLabel>
      <Heading
        {...headingProps}
        id={headingId}
        class={first ? undefined : "m-0 text-[1.75rem] font-bold wrap-anywhere"}
      >
        {heading}
      </Heading>
      {lede && <Lede>{lede}</Lede>}
      {children}
    </section>
  );
}

/**
 * A step's main button and any second ones, with a note after them, on one row. The size of its
 * buttons and the space above them are set here, so a page's Button takes no `size` in it.
 */
export function StepActions({
  stack,
  class: extra,
  children,
}: {
  /** On a phone the buttons lie under each other, as wide as the row. */
  stack?: boolean;
  class?: string;
  children: ComponentChildren;
}) {
  return (
    <div
      class={cn(
        "mt-6 flex flex-wrap items-center gap-x-3 gap-y-2 first:mt-0 *:[button]:min-h-9",
        stack && "max-sm:flex-col max-sm:items-stretch",
        extra,
      )}
    >
      {children}
    </div>
  );
}
