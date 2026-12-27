// The top of every page: the localhost bar and the header with the menu.

import { useEffect, useRef } from "preact/hooks";
import { buttonVariants } from "#components/ui/button";
import { useI18n } from "../i18n/I18n.tsx";
import type { Route } from "../lib/routes.ts";
import { LiveDot } from "./icons.tsx";
import { Link } from "./Link.tsx";

const MENU: ReadonlyArray<readonly ["send" | "request" | "how" | "privacy", string]> = [
  ["send", "/send"],
  ["request", "/request"],
  ["how", "/how"],
  ["privacy", "/privacy"],
];

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * On localhost, a yellow bar at the top of the page saying the links won't work on other computers.
 * It scrolls away with the page, so the header keeps its height and anchors still land below it.
 */
export function LocalhostBar() {
  const { t } = useI18n();
  if (typeof location === "undefined" || !LOCAL_HOSTS.has(location.hostname)) {
    return null;
  }
  return (
    <p
      role="note"
      data-banner="localhost"
      class="m-0 bg-yellow-300 px-4 py-1.5 text-center text-sm text-black"
    >
      {t.common.localhost}
    </p>
  );
}

export function Header({
  current,
  live,
}: {
  current: Route;
  /** The menu items with something open, a send on its way or a waiting request: each shows a live dot. */
  live: { send: boolean; request: boolean };
}) {
  const { t } = useI18n();
  const menu = useRef<HTMLElement>(null);
  // Not scrollIntoView, which would scroll the page too: the header lies in the page's scroll padding.
  const centre = (link: HTMLElement | null | undefined) => {
    if (menu.current && link) {
      menu.current.scrollLeft =
        link.offsetLeft -
        menu.current.offsetLeft -
        (menu.current.clientWidth - link.offsetWidth) / 2;
    }
  };
  useEffect(() => centre(menu.current?.querySelector<HTMLElement>("[aria-current]")), [current]);
  return (
    // Sticky with its height taken back, so it lies over the page like a fixed header but starts
    // below the localhost bar.
    <header class="sticky top-0 z-50 -mb-[calc(4rem+1px)] border-b border-border/60 bg-background/70 backdrop-blur-xl backdrop-saturate-150">
      <div class="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-3 sm:gap-4 sm:px-4">
        <Link
          href="/"
          aria-current={current === "landing" ? "page" : undefined}
          class="flex items-center gap-2 rounded-md text-[1.05rem] font-bold tracking-tight no-underline"
        >
          {/* The mark: a shepherd's crook, upright and bent over what it looks after. Same drawing as public/favicon.svg, and like it flips with the theme (docs/decisions/0035-logo-flips-with-the-theme.md). */}
          <svg
            class="size-8 flex-none rounded-md bg-foreground text-background"
            viewBox="0 0 32 32"
            fill="none"
            stroke="currentColor"
            stroke-width="3"
            stroke-linecap="round"
            aria-hidden="true"
            focusable="false"
          >
            <path d="M11.25 24.25V12.75a5 5 0 0 1 10 0v.5" />
            <circle cx="21.25" cy="19.75" r="2.5" fill="currentColor" stroke="none" />
          </svg>
          <span class="max-sm:sr-only">{t.product}</span>
        </Link>
        {/* With large text on a phone the menu scrolls by itself, not the page. The padding keeps the focus rings whole. */}
        <nav
          ref={menu}
          aria-label={t.menu.label}
          class="-m-2 min-w-0 overflow-x-auto p-2"
          onFocusIn={({ target }) =>
            target instanceof HTMLElement && target.matches(":focus-visible") && centre(target)
          }
        >
          <ul class="flex items-center gap-0.5 sm:gap-1">
            {MENU.map(([section, href]) => {
              const here = section === current;
              return (
                // Below 26rem Privacy is only in the footer: all four fit at the phone size from 396 px in Swedish.
                <li key={section} class={section === "privacy" ? "max-[26rem]:hidden" : undefined}>
                  <Link
                    href={href}
                    aria-current={here ? "page" : undefined}
                    class={`${buttonVariants({ variant: here ? "secondary" : "ghost" })} relative whitespace-nowrap max-sm:h-11 max-sm:px-1.5 max-sm:text-[0.9375rem]`}
                  >
                    {t.menu[section]}
                    {(section === "send" || section === "request") && live[section] && (
                      // On phones in the link's corner, taking no width: with both dots beside the text, the
                      // Swedish row overflows at 320 px.
                      <span class="max-sm:absolute max-sm:top-1 max-sm:right-0">
                        <LiveDot />
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </header>
  );
}
