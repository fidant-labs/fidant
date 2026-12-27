// The frame of the docs pages (DOCS in step-list.ts): a side menu in four groups that lists the
// headings of the page it is on and marks the one the reader has scrolled to, then the page, then
// links to the previous and next page.

import { type ComponentChildren, createContext, type Ref } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { appIcon } from "#components/icons";
import { buttonVariants } from "#components/ui/button";
import { Link, TextLink } from "../../components/Link.tsx";
import { Page } from "../../components/layout.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import { technicalText } from "../../i18n/texts.ts";
import { cn } from "../../lib/cn.ts";
import { currentSection } from "./current-section.ts";
import { DETAILS, DOCS, STEPS } from "./step-list.ts";

export type Heading = { id: string; heading: string };

/** The English path of the docs page shown, so a linked word on it doesn't link back to it. */
export const HerePath = createContext<string | undefined>(undefined);

/**
 * The id of the section the reader is in (see currentSection). One observer per section watches
 * the region from far above the page down to a line near the top of the viewport, so a section
 * that a jump (to the top, Home) moves across the line in one step still reports an entry.
 * A marker at the top of the content tells whether the reader has scrolled past it. Only
 * IntersectionObserver, no scroll handler, so nothing runs or measures while the page scrolls.
 */
function useCurrentSection(ids: readonly string[]) {
  const [current, setCurrent] = useState<string>();
  const start = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const key = ids.join(" ");
  useEffect(() => {
    const reached = new Set<string>();
    let atEnd = false;
    let scrolled = false;
    const pick = () => setCurrent(currentSection(ids, reached, atEnd, scrolled));
    const band = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            reached.add(entry.target.id);
          } else {
            reached.delete(entry.target.id);
          }
        }
        pick();
      },
      { rootMargin: "100000px 0px -80% 0px" },
    );
    const bottom = new IntersectionObserver(([entry]) => {
      atEnd = entry?.isIntersecting ?? false;
      pick();
    });
    const top = new IntersectionObserver(([entry]) => {
      scrolled = !(entry?.isIntersecting ?? true);
      pick();
    });
    for (const id of ids) {
      const section = document.getElementById(id);
      if (section) {
        band.observe(section);
      }
    }
    if (end.current) {
      bottom.observe(end.current);
    }
    if (start.current) {
      top.observe(start.current);
    }
    return () => {
      band.disconnect();
      bottom.disconnect();
      top.disconnect();
    };
  }, [key]);
  return { current, start, end };
}

/**
 * The menu scrolls with the page until the open page's entry reaches the top, then stops there:
 * it sticks at minus that entry's distance from the menu's top, which CSS can't know, so this
 * measures it into --open-top when the page opens and whenever a group in it changes size, never on
 * scroll. The menu ends at the bottom of the window once it has stopped, and scrolls on its own
 * from there, so its last entries are in reach on a short window.
 */
function useOpenEntryOffset(href: string) {
  const nav = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const menu = nav.current;
    if (!menu) {
      return;
    }
    const measure = () => {
      const entry = menu.querySelector("[data-open]");
      const top = entry
        ? entry.getBoundingClientRect().top - menu.getBoundingClientRect().top + menu.scrollTop
        : 0;
      menu.style.setProperty("--open-top", `${Math.round(top)}px`);
    };
    measure();
    const resized = new ResizeObserver(measure);
    for (const group of menu.children) {
      resized.observe(group);
    }
    return () => resized.disconnect();
  }, [href]);
  return nav;
}

export function DocsLayout({
  href,
  headings,
  contentRef,
  children,
}: {
  /** The English path of the page shown, one of DOCS. */
  href: string;
  /** The sections of this page that the menu lists and follows. */
  headings: readonly Heading[];
  contentRef?: Ref<HTMLDivElement>;
  children: ComponentChildren;
}) {
  const h = technicalText(useI18n().lang).how;
  const { current: here, start, end } = useCurrentSection(headings.map(({ id }) => id));
  const label = (path: string): string => {
    const step = STEPS.find((s) => `/how/${s.slug}` === path);
    if (step) {
      return h.nav[step.id];
    }
    const names: Record<string, string> = {
      "/how": h.menu.intro,
      "/how/send": h.menu.send,
      "/how/request": h.menu.request,
      "/how/slack": h.menu.slack,
      "/how/cli": h.menu.cli,
      "/how/overview": h.overview,
    };
    const detail = DETAILS.find(({ slug }) => `/how/${slug}` === path);
    return detail ? h.detailPages[detail.slug].title : (names[path] ?? path);
  };
  const marker = (on: boolean) =>
    on
      ? "border-foreground text-foreground"
      : "border-transparent text-muted-foreground hover:text-foreground";

  // On the overview the sections are the steps, so the marker moves along the steps in the menu.
  const overview = href === "/how/overview";
  const hereStep = STEPS.find((step) => step.id === here);
  const item = (path: string) => {
    const page = path === href;
    const marked = overview
      ? path === (hereStep ? `/how/${hereStep.slug}` : "/how/overview")
      : page && here === undefined;
    return (
      <li key={path} data-open={page ? "" : undefined}>
        <Link
          href={path}
          aria-current={page ? "page" : undefined}
          class={`-ml-px flex items-center gap-2 border-l-2 py-1.5 pl-4 ${page ? "font-semibold" : ""} ${marker(marked)}`}
        >
          {appIcon(path, "size-4 shrink-0")}
          {label(path)}
        </Link>
        {page && !overview && headings.length > 0 && (
          <ol class="m-0 mb-1 list-none p-0 text-[0.88rem]">
            {headings.map(({ id, heading }) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  aria-current={here === id ? "location" : undefined}
                  class={`-ml-px block border-l-2 py-1 pl-7 ${marker(here === id)}`}
                >
                  {heading}
                </a>
              </li>
            ))}
          </ol>
        )}
      </li>
    );
  };
  const group = (title: string, paths: readonly string[]) => (
    <div class="mb-6 last:mb-0">
      <p class="m-0 mb-2 text-[0.8rem] font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </p>
      <ol aria-label={title} class="m-0 list-none border-l border-border p-0">
        {paths.map(item)}
      </ol>
    </div>
  );

  const menu = (
    <>
      {group(h.menu.start, DOCS.start)}
      {group(h.menu.apps, DOCS.apps)}
      {group(h.menu.depth, DOCS.depth)}
      {group(h.menu.details, DOCS.details)}
    </>
  );
  const nav = useOpenEntryOffset(href);

  const order = [...DOCS.start, ...DOCS.apps, ...DOCS.depth, ...DOCS.details];
  const at = order.indexOf(href as (typeof order)[number]);
  const previous = at > 0 ? order[at - 1] : undefined;
  const next = at >= 0 ? order[at + 1] : undefined;

  return (
    <Page column="max-w-6xl pb-20 lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-12">
      {/* From lg only: the bar below lg is one Tab stop. */}
      <div class="fixed top-20 z-60 not-focus-within:sr-only max-lg:hidden">
        <a href="#content" class={cn(buttonVariants({ size: "sm" }), "transition-none")}>
          {h.menu.skip}
        </a>
      </div>
      {/* Below lg the menu folds into a bar that names the open page, so the text comes first. It
          folds only the list of pages, never page text. Keyed by page, so a new page starts it
          closed; choosing a heading on this page closes it too. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: it listens for clicks on its links, which Enter on a link fires too. */}
      <details
        key={href}
        data-docs-bar
        class="group sticky top-[calc(4rem+1px)] z-40 -mx-4 mb-10 border-b border-border bg-background/90 px-4 backdrop-blur-xl lg:hidden"
        onClick={(event) => {
          if ((event.target as Element).closest("a")) {
            event.currentTarget.open = false;
          }
        }}
      >
        <summary class="flex cursor-pointer list-none items-center gap-2 h-12 text-[0.95rem] [&::-webkit-details-marker]:hidden">
          <span class="shrink-0 text-muted-foreground">{h.menu.label}</span>
          <span aria-hidden="true" class="text-muted-foreground">
            ·
          </span>
          <span class="min-w-0 truncate font-medium">{label(href)}</span>
          <span aria-hidden="true" class="ml-auto transition-transform group-open:rotate-180">
            ▾
          </span>
        </summary>
        <nav
          aria-label={h.menu.label}
          class="max-h-[calc(100dvh-8rem)] overflow-y-auto pt-2 pb-6 text-[0.95rem]"
        >
          {menu}
        </nav>
      </details>
      {/* Its scroll padding adds an entry's height, because Firefox leaves a focused entry half hidden. */}
      <nav
        ref={nav}
        aria-label={h.menu.label}
        class="hidden text-[0.95rem] lg:sticky lg:top-[calc(4.5rem-var(--open-top,0px))] lg:-mx-1.5 lg:block lg:max-h-[calc(100dvh-4.5rem+var(--open-top,0px))] lg:scroll-pt-[calc(4rem+var(--open-top,0px))] lg:self-start lg:overflow-y-auto lg:px-1.5 lg:pb-6"
      >
        {menu}
      </nav>
      <div ref={contentRef ?? null} id="content" class="min-w-0 scroll-mt-8">
        <div ref={start} aria-hidden="true" />
        <HerePath.Provider value={href}>{children}</HerePath.Provider>
        {(previous || next) && (
          <nav
            aria-label={h.pages}
            class="mt-12 flex flex-wrap justify-between gap-6 border-t border-border pt-8 text-[1.05rem]"
          >
            {previous ? (
              <p class="m-0">
                <span class="block text-[0.85rem] text-muted-foreground">← {h.previous}</span>
                <TextLink href={previous}>{label(previous)}</TextLink>
              </p>
            ) : (
              <span />
            )}
            {next && (
              <p class="m-0 text-right">
                <span class="block text-[0.85rem] text-muted-foreground">{h.next} →</span>
                <TextLink href={next}>{label(next)}</TextLink>
              </p>
            )}
          </nav>
        )}
        <div ref={end} aria-hidden="true" />
      </div>
    </Page>
  );
}
