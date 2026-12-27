import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

/**
 * Step 3 of the request page, the links, which waits below the fold until the person
 * continues or scrolls to it. `section` finds it while `shown`. Once its heading is on screen, or
 * its top reaches the top of a screen too low for that, it is the open step (`seenLinks`), which
 * `onSeen` hears. Once its top reaches the top (`atLinks`), step 2 lets go of the height that kept it
 * out of view: by then a scroll or a glide has arrived, so the scroll back that keeps the screen
 * still doesn't break it off. The heading has no size while the page is hidden.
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
    const check = () => {
      const heading = step.querySelector("h2")?.getBoundingClientRect();
      if (!heading?.height) {
        return;
      }
      // The room that a bar or pill fixed over the end of the screen takes (styles.css).
      const room = parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0;
      const margin = parseFloat(getComputedStyle(step).scrollMarginTop) || 0;
      const top = step.getBoundingClientRect().top;
      const atTop = top <= margin + 1;
      if (atTop || heading.bottom <= innerHeight - room) {
        setSeenLinks(true);
      }
      if (atTop) {
        topRef.current = top;
        setAtLinks(true);
      }
    };
    // Hears the page's size at once, when it may be on screen already, and as the pill's room comes or goes.
    // A frame later: the redraw changes the size again, which WebKit reports as an error in the same frame.
    let frame = 0;
    const resized = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(check);
    });
    resized.observe(document.documentElement);
    addEventListener("scroll", check, { passive: true });
    addEventListener("resize", check);
    return () => {
      resized.disconnect();
      cancelAnimationFrame(frame);
      removeEventListener("scroll", check);
      removeEventListener("resize", check);
    };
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
