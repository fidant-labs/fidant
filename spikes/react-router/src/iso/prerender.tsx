// Renders a page of the preact-iso variant at build time (vite.config.ts), with no browser around.

import prerender, { locationStub } from "preact-iso/prerender";
import { I18nProvider } from "../../../../apps/web/src/i18n/I18n.tsx";
import { pathLanguage } from "../../../../apps/web/src/i18n/language.ts";
import { loadLanguage } from "../../../../apps/web/src/i18n/texts.ts";
import { App } from "./app.tsx";

export async function renderPage(path: string): Promise<string> {
  // LocationProvider and the Slack route read `location`.
  locationStub(path);
  const lang = pathLanguage(path) ?? "en";
  await loadLanguage(lang);
  // The html ends in <script type="isodata">, which tells preact-iso's hydrate to hydrate.
  const { html } = await prerender(
    <I18nProvider initial={lang}>
      <App />
    </I18nProvider>,
  );
  return html;
}
