// The control: apps/web's landing and Slack pages picked by location.pathname, with no router and
// no compat import of its own, so its script size is the baseline the routers are measured against.
// Links are plain page loads.

import { render } from "preact";
import { I18nProvider } from "../../../../apps/web/src/i18n/I18n.tsx";
import { barePath, startLanguage } from "../../../../apps/web/src/i18n/language.ts";
import { loadLanguage, loadSiteParts } from "../../../../apps/web/src/i18n/texts.ts";
import { SlackPage } from "../../../../apps/web/src/pages/apps/SlackPage.tsx";
import { LandingPage } from "../../../../apps/web/src/pages/landing/LandingPage.tsx";
import { siteParts } from "../../../../apps/web/src/site-files.ts";

const lang = startLanguage(location.pathname);
const path = barePath(location.pathname);
await Promise.all([loadLanguage(lang), loadSiteParts(lang, siteParts(path))]);

const root = document.getElementById("app");
if (root) {
  render(
    <I18nProvider initial={lang}>
      {/^\/apps\/slack\/?$/.test(path) ? <SlackPage page="slack" /> : <LandingPage />}
    </I18nProvider>,
    root,
  );
}
