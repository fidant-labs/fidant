// Renders the public pages at build time (see vite.config.ts), with no browser around.

import { SLACK_INSTALLED_PAGE, SLACK_NOT_INSTALLED_PAGE } from "@fidant/protocol";
import prerender, { locationStub } from "preact-iso/prerender";
import { App, loadRoute, pageDescription, pageTitle } from "./App.tsx";
import { I18nProvider } from "./i18n/I18n.tsx";
import { type Lang, localizedPath } from "./i18n/language.ts";
import { loadLanguage, loadSiteParts, loadTechnical, siteText } from "./i18n/texts.ts";
import { DETAILS, STEPS } from "./pages/how/step-list.ts";

await Promise.all(
  (["en", "sv"] as const).flatMap((lang) => [
    loadLanguage(lang),
    loadSiteParts(lang),
    loadTechnical(lang),
  ]),
);
await Promise.all(
  (["send", "receive", "how", "request"] as const).map((route) => loadRoute(route, "en")),
);

/** Every public page, by its English path. */
export const PAGES: readonly string[] = [
  "/",
  "/send",
  // HANDOFF_PAGE, which released CLIs' `fidant browser` opens: the same send page (0110 point 2).
  "/send/file",
  "/how",
  "/how/send",
  "/how/request",
  "/how/overview",
  "/how/slack",
  "/how/cli",
  ...STEPS.map((step) => `/how/${step.slug}`),
  ...DETAILS.map((page) => `/how/${page.slug}`),
  "/about",
  "/privacy",
  "/security",
  "/terms",
  "/apps",
  "/apps/cli",
  "/apps/slack",
  SLACK_INSTALLED_PAGE,
  SLACK_NOT_INSTALLED_PAGE,
  "/request",
];

/** Any path no page has: it renders the not-found page. */
export const NOT_FOUND = "/404";

/** Sets the global `location` to the page's address, so render one page at a time. */
export async function renderPage(
  path: string,
  lang: Lang,
): Promise<{ markup: string; title: string; description: string }> {
  const t = siteText(lang);
  // The live site's host, so the landing page's example link names it and no localhost bar shows.
  locationStub(`https://fidant.se${localizedPath(path, lang)}`);
  const { html } = await prerender(
    <I18nProvider initial={lang}>
      <App secure theme="system" prerender={path} />
    </I18nProvider>,
  );
  // ponytail: only preact-iso's hydrate reads this marker, and main.tsx renders instead.
  const markup = html.replace(/<script type="isodata"><\/script>$/, "");
  if (markup.includes(' style="')) {
    throw new Error(`renderPage: ${path} renders a style attribute, which the CSP blocks`);
  }
  return { markup, title: pageTitle(t, path, lang), description: pageDescription(t, path, lang) };
}
