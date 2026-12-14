// Renders the public pages at build time (see vite.config.ts), with no browser around.

import prerender, { locationStub } from "preact-iso/prerender";
import { App, pageDescription, pageTitle } from "./App.tsx";
import { I18nProvider } from "./i18n/I18n.tsx";
import { type Lang, localizedPath } from "./i18n/language.ts";
import { loadLanguage, loadSiteParts, loadTechnical, siteText } from "./i18n/texts.ts";
import { ROUTES } from "./lib/routes.ts";

await Promise.all(
  (["en", "sv"] as const).flatMap((lang) => [
    loadLanguage(lang),
    loadSiteParts(lang),
    loadTechnical(lang),
  ]),
);

/** Every public page, by its English path. */
export const PAGES: readonly string[] = Object.keys(ROUTES);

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
      <App secure theme="system" prerender />
    </I18nProvider>,
  );
  // ponytail: only hydrate reads the isodata marker and the comments around a part that waited on a
  // lazy page (<!--$s-->), and main.tsx renders instead.
  const markup = html
    .replace(/<script type="isodata"><\/script>$/, "")
    .replace(/<!--\/?\$s-->/g, "");
  if (markup.includes(' style="')) {
    throw new Error(`renderPage: ${path} renders a style attribute, which the CSP blocks`);
  }
  return { markup, title: pageTitle(t, path, lang), description: pageDescription(t, path, lang) };
}
