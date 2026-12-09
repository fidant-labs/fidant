// The files the build writes for search engines and AI assistants, from the same page list as the prerender.
// The client imports ORIGIN and pageUrl from here too, so it must not import node: modules.

import { SLACK_INSTALLED_PAGE, SLACK_NOT_INSTALLED_PAGE } from "@fidant/protocol";
import { type Lang, localizedPath } from "./i18n/language.ts";

export const ORIGIN = "https://fidant.se";

/** Pages kept out of search, the sitemap and llms.txt: the two only Slack's install sends a browser to. */
export const UNLISTED: readonly string[] = [SLACK_INSTALLED_PAGE, SLACK_NOT_INSTALLED_PAGE];

/** Pages that show another page, by its path: their canonical address is that page's. */
export const SAME_AS: Readonly<Record<string, string>> = { "/send/file": "/send" };

/** The canonical address of a page in `lang`: no trailing slash except the root. */
export function pageUrl(path: string, lang: Lang): string {
  return ORIGIN + localizedPath(SAME_AS[path] ?? path, lang);
}

/** The pages that show the technical text (en.ts or sv.ts), by English path: /how and the pages under it. */
export function usesTechnicalText(path: string): boolean {
  return /^\/how(\/|$)/.test(path);
}

/** The parts of the technical text that only one /how page loads, each in its own file (`i18n/<part>-<lang>.ts`). */
export type TechnicalPart = "cli" | "traces" | "glossary" | "protect";

/** The /how pages that load a part of their own, by their slug. */
const PART_OF_PAGE: Readonly<Record<string, TechnicalPart>> = {
  cli: "cli",
  traces: "traces",
  tech: "glossary",
  risks: "protect",
};

/** The parts a page's own text needs besides the technical text every /how page loads, by English path. */
export function technicalParts(path: string): TechnicalPart[] {
  const slug = /^\/how\/([a-z-]+)\/?$/.exec(path)?.[1] ?? "";
  const part = Object.hasOwn(PART_OF_PAGE, slug) ? PART_OF_PAGE[slug] : undefined;
  return part ? [part] : [];
}

/** The parts of the site text that only some pages load, each in its own file (`i18n/site-<part>-<lang>.ts`). */
export const SITE_PARTS = ["transfer", "info"] as const;
export type SitePart = (typeof SITE_PARTS)[number];

/**
 * The parts of the site text a page needs besides the text every page loads, by English path.
 * The send (a file or a secret), request, receive and submit pages share one part, and the privacy,
 * about, terms, security and apps pages another, which /how/slack needs too for the Slack app's
 * text, so fetching a part doesn't tell which of its pages opened.
 */
export function siteParts(path: string): SitePart[] {
  if (/^\/(send|request)(\/|$)|^\/[rs]\//.test(path)) {
    return ["transfer"];
  }
  return /^\/(privacy|about|terms|security|apps)(\/|$)|^\/how\/slack\/?$/.test(path)
    ? ["info"]
    : [];
}

export function sitemap(urls: readonly string[]): string {
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
    ...urls.map((url) => `  <url><loc>${url}</loc></url>`),
    "</urlset>",
    "",
  ].join("\n");
}

type LlmsSection = {
  heading: string;
  pages: ReadonlyArray<{ title: string; description: string; url: string }>;
};

/** The llms.txt format (https://llmstxt.org): a title, a summary, any details, then sections of links. */
export function llmsTxt(
  tagline: string,
  sections: readonly LlmsSection[],
  details?: string,
): string {
  return [
    "# Fidant",
    `> ${tagline}`,
    ...(details ? [details] : []),
    ...sections.map(({ heading, pages }) =>
      [
        `## ${heading}`,
        pages
          .map(({ title, description, url }) => `- [${title}](${url}): ${description}`)
          .join("\n"),
      ].join("\n\n"),
    ),
  ]
    .join("\n\n")
    .concat("\n");
}
