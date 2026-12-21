// The page's column, and the sections set off in it: a step's, and a text page's.

import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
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
 * `active`: the open step, where the menu's link to the send or request page scrolls (App). Step 3
 * opens once the sender or requester has seen it, so a new link doesn't pull them past step 2.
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

/**
 * Step 3 of the send and request pages, the links, which waits below the fold until the person
 * continues or scrolls to it. `section` finds it while `shown`. Once its heading is on screen, it is
 * the open step (`seenLinks`), which `onSeen` hears. Once its top reaches the top (`atLinks`), step 2
 * lets go of the height that kept it out of view: by then a scroll or a glide has arrived, so the
 * scroll back that keeps the screen still doesn't break it off. The heading has no size while the
 * page is hidden.
 */
export function useLinksStep(
  section: () => HTMLElement | null | undefined,
  shown: boolean,
  onSeen: (seen: boolean) => void,
) {
  const [atLinks, setAtLinks] = useState(false);
  const [seenLinks, setSeenLinks] = useState(false);
  useEffect(() => onSeen(seenLinks), [onSeen, seenLinks]);
  // Where its top was on screen just before step 2 let go of its height.
  const topRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!shown) {
      setAtLinks(false);
      setSeenLinks(false);
      return;
    }
    const step = section();
    if (atLinks || !step) {
      return;
    }
    const onScroll = () => {
      const heading = step.querySelector("h2")?.getBoundingClientRect();
      if (!heading?.height) {
        return;
      }
      if (heading.bottom <= innerHeight) {
        setSeenLinks(true);
      }
      const margin = parseFloat(getComputedStyle(step).scrollMarginTop) || 0;
      const top = step.getBoundingClientRect().top;
      if (top <= margin + 1) {
        topRef.current = top;
        setAtLinks(true);
      }
    };
    // It may be on screen already, if the page was scrolled down when it appeared.
    onScroll();
    addEventListener("scroll", onScroll, { passive: true });
    return () => removeEventListener("scroll", onScroll);
  }, [shown, atLinks]);
  // The space goes from above step 3, so the page scrolls back by as much and nothing on screen moves.
  useLayoutEffect(() => {
    const before = topRef.current;
    topRef.current = undefined;
    const step = section();
    if (atLinks && before !== undefined && step) {
      scrollBy({ top: step.getBoundingClientRect().top - before, behavior: "instant" });
    }
  }, [atLinks]);
  return { atLinks, setAtLinks, seenLinks, setSeenLinks };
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
