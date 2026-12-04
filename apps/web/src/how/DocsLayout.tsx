// The frame of the docs pages (DOCS in step-list.ts): a side menu in two groups that lists the
// headings of the page it is on and marks the one the reader has scrolled to, then the page, then
// links to the previous and next page. Kept apart from Drawing.tsx so /how/slack and /how/cli
// don't need the drawings.

import type { ComponentChildren, Ref } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { appIcon } from "#components/icons";
import { useI18n } from "../i18n/I18n.tsx";
import { Link } from "../ui.tsx";
import { DOCS, STEPS } from "./step-list.ts";

export type Heading = { id: string; heading: string };

const link = "rounded-sm font-medium underline underline-offset-4";

/**
 * The id of the section the reader is in: the first of `ids` that crosses a band near the top of
 * the viewport, or the last one once the end of the page is in view. Undefined above the first.
 * IntersectionObserver, not a scroll handler, so nothing measures layout while the page scrolls.
 */
function useCurrentSection(ids: readonly string[]) {
  const [current, setCurrent] = useState<string>();
  const end = useRef<HTMLDivElement>(null);
  const key = ids.join(" ");
  useEffect(() => {
    const inBand = new Set<string>();
    let atEnd = false;
    // The last section that left the band upwards, current until the next one enters the band.
    let above: string | undefined;
    const pick = () => setCurrent(atEnd ? ids.at(-1) : (ids.find((id) => inBand.has(id)) ?? above));
    const band = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = entry.target.id;
          if (entry.isIntersecting) {
            inBand.add(id);
          } else {
            inBand.delete(id);
            if (entry.boundingClientRect.top < (entry.rootBounds?.top ?? 0)) {
              above = id;
            } else if (above === id) {
              above = ids[ids.indexOf(id) - 1];
            }
          }
        }
        pick();
      },
      { rootMargin: "-20% 0px -70% 0px" },
    );
    const bottom = new IntersectionObserver(([entry]) => {
      atEnd = entry?.isIntersecting ?? false;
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
    return () => {
      band.disconnect();
      bottom.disconnect();
    };
  }, [key]);
  return { current, end };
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
  const { t } = useI18n();
  const h = t.how;
  const { current: here, end } = useCurrentSection(headings.map(({ id }) => id));
  const label = (path: string): string => {
    const step = STEPS.find((s) => `/how/${s.slug}` === path);
    if (step) {
      return h.nav[step.id];
    }
    const names: Record<string, string> = {
      "/how": h.menu.intro,
      "/how/use": h.menu.use,
      "/security": h.menu.security,
      "/how/slack": h.menu.slack,
      "/how/cli": h.menu.cli,
      "/how/overview": h.overview,
    };
    return names[path] ?? path;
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
    // The open page's entry, with its headings, sticks below the header while the page scrolls.
    // The lists around it are `contents` from lg, so the whole menu is the box it sticks in.
    return (
      <li
        key={path}
        class={`border-l border-border ${page ? "lg:sticky lg:top-28 lg:z-10 lg:bg-background" : ""}`}
      >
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
    <div class="mb-6 last:mb-0 lg:contents">
      <p class="m-0 mb-2 text-[0.8rem] font-semibold tracking-wide text-muted-foreground uppercase lg:mt-6 lg:first:mt-0">
        {title}
      </p>
      {/* role="list" keeps it a list for screen readers while `contents` drops its box. */}
      {/* biome-ignore lint/a11y/noRedundantRoles: some browsers drop the list role of a `contents` list */}
      <ol role="list" class="m-0 list-none p-0 lg:contents">
        {paths.map(item)}
      </ol>
    </div>
  );

  const order = [...DOCS.start, ...DOCS.apps, ...DOCS.depth];
  const at = order.indexOf(href as (typeof order)[number]);
  const previous = at > 0 ? order[at - 1] : undefined;
  const next = at >= 0 ? order[at + 1] : undefined;

  return (
    <main class="mx-auto max-w-6xl px-4 pt-28 pb-20 lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-12 lg:pt-36">
      <nav aria-label={h.steps} class="mb-10 text-[0.95rem] lg:mb-0">
        {group(h.menu.start, DOCS.start)}
        {group(h.menu.apps, DOCS.apps)}
        {group(h.menu.depth, DOCS.depth)}
      </nav>
      <div ref={contentRef ?? null} class="min-w-0">
        {children}
        {(previous || next) && (
          <nav
            aria-label={h.pages}
            class="mt-12 flex flex-wrap justify-between gap-6 border-t border-border pt-8 text-[1.05rem]"
          >
            {previous ? (
              <p class="m-0">
                <span class="block text-[0.85rem] text-muted-foreground">← {h.previous}</span>
                <Link href={previous} class={link}>
                  {label(previous)}
                </Link>
              </p>
            ) : (
              <span />
            )}
            {next && (
              <p class="m-0 text-right">
                <span class="block text-[0.85rem] text-muted-foreground">{h.next} →</span>
                <Link href={next} class={link}>
                  {label(next)}
                </Link>
              </p>
            )}
          </nav>
        )}
        <div ref={end} aria-hidden="true" />
      </div>
    </main>
  );
}
