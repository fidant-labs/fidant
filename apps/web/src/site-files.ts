// The files the build writes for search engines and AI assistants, from the same page list as the prerender.
// The client imports ORIGIN and pageUrl from here too, so it must not import node: modules.

import { SLACK_INSTALLED_PAGE, SLACK_NOT_INSTALLED_PAGE } from "@fidant/protocol";
import { type Lang, localizedPath } from "./i18n/language.ts";

export const ORIGIN = "https://fidant.se";

/**
 * Pages kept out of search, the sitemap and llms.txt: the two only Slack's install sends a browser
 * to, and the Ask for a file page, until a sender can answer its requests (FID-645).
 */
export const UNLISTED: readonly string[] = [SLACK_INSTALLED_PAGE, SLACK_NOT_INSTALLED_PAGE, "/a"];

/** Pages that show another page, by its path: their canonical address is that page's. */
export const SAME_AS: Readonly<Record<string, string>> = { "/send": "/send/file" };

/** The canonical address of a page in `lang`: no trailing slash except the root. */
export function pageUrl(path: string, lang: Lang): string {
  return ORIGIN + localizedPath(SAME_AS[path] ?? path, lang);
}

/** The pages that show the technical text (en.ts or sv.ts), by English path: /how, its steps and /apps/cli. */
export function usesTechnicalText(path: string): boolean {
  return /^\/(how(\/|$)|apps\/cli$)/.test(path);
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

/** The llms.txt format (https://llmstxt.org): a title, a summary, then sections of links. */
export function llmsTxt(tagline: string, sections: readonly LlmsSection[]): string {
  return [
    "# Fidant",
    `> ${tagline}`,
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
