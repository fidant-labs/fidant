// The bar on the send, Request a file and submit pages while the server is out of reach.

import type { ComponentChildren } from "preact";

/**
 * A page's `banner` while the server is out of reach: a bar like the localhost bar, just below the
 * header. A window with room for it holds it there while the page scrolls, and what gets focus or is
 * scrolled to stops below it; in a smaller one it scrolls away (`--lost-fits` in styles.css). The
 * header gives its height back to the page, so the top margin puts the bar under it, and the bottom
 * margin gives that back too: the page moves down by the bar's height only.
 */
export function LostServer({
  shown,
  children,
}: {
  /** The page it is on is the one shown. */
  shown: boolean;
  children: ComponentChildren;
}) {
  return (
    <p
      role="alert"
      data-banner="lost-server"
      data-shown={shown || undefined}
      class="sticky top-[min(4rem+1px,var(--lost-fits))] z-40 mt-[calc(4rem+1px)] -mb-[calc(4rem+1px)] bg-red-700 px-4 py-1.5 text-center text-sm text-white"
    >
      {children}
    </p>
  );
}
