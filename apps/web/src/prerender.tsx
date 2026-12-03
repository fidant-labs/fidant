// Renders the public pages at build time (see vite.config.ts), with no browser around.

import { SLACK_INSTALLED_PAGE, SLACK_NOT_INSTALLED_PAGE } from "@fidant/protocol";
import { renderToString } from "preact-render-to-string";
import { App, loadRoute, pageDescription, pageTitle } from "./App.tsx";
import { STEPS } from "./how/step-list.ts";
import { I18nProvider } from "./i18n/I18n.tsx";
import type { Lang } from "./i18n/language.ts";
import { loadLanguage, loadTechnical, siteText } from "./i18n/texts.ts";

await Promise.all(
  (["en", "sv"] as const).flatMap((lang) => [loadLanguage(lang), loadTechnical(lang)]),
);
await Promise.all((["send", "receive", "how"] as const).map((route) => loadRoute(route, "en")));

/** Every public page, by its English path. */
export const PAGES: readonly string[] = [
  "/",
  "/send",
  "/send/file",
  "/send/secret",
  "/how",
  ...STEPS.map((step) => `/how/${step.slug}`),
  "/about",
  "/privacy",
  "/security",
  "/terms",
  "/apps",
  "/apps/cli",
  "/apps/slack",
  SLACK_INSTALLED_PAGE,
  SLACK_NOT_INSTALLED_PAGE,
];

/** Pages only Slack's install sends a browser to: kept out of search, the sitemap and llms.txt. */
export const UNLISTED: readonly string[] = [SLACK_INSTALLED_PAGE, SLACK_NOT_INSTALLED_PAGE];

/** Any path no page has: it renders the not-found page. */
export const NOT_FOUND = "/404";

export function renderPage(
  path: string,
  lang: Lang,
): { markup: string; title: string; description: string } {
  const t = siteText(lang);
  const markup = renderToString(
    <I18nProvider initial={lang}>
      <App secure theme="system" prerender={path} />
    </I18nProvider>,
  );
  if (markup.includes(' style="')) {
    throw new Error(`renderPage: ${path} renders a style attribute, which the CSP blocks`);
  }
  return { markup, title: pageTitle(t, path), description: pageDescription(t, path) };
}
