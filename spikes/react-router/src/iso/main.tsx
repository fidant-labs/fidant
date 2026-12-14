// The preact-iso variant: apps/web's landing and Slack pages on preact-iso's router, with the Slack
// page's code split out and a fake transfer page kept mounted. The build prerenders / and
// /apps/slack (prerender.tsx); the client hydrates those.

import { hydrate } from "preact-iso";
import { I18nProvider } from "../../../../apps/web/src/i18n/I18n.tsx";
import { type Lang, localizedPath, startLanguage } from "../../../../apps/web/src/i18n/language.ts";
import { loadLanguage } from "../../../../apps/web/src/i18n/texts.ts";
import { App, shown } from "./app.tsx";

// Back or Forward to an entry made before a language switch shows the address in the current
// language, as App.tsx's onPop does. Added before LocationProvider's listener, so it reads the fixed address.
addEventListener("popstate", () => {
  const current = localizedPath(location.pathname, document.documentElement.lang as Lang);
  if (current !== location.pathname) {
    history.replaceState(history.state, "", current + location.search + location.hash);
  }
});

const lang = startLanguage(location.pathname);
await loadLanguage(lang);
shown.href = location.href;

const root = document.getElementById("app");
if (root) {
  // The preview server answers any address without a file of its own with the prerendered /.
  if (root.dataset.path !== location.pathname) {
    root.replaceChildren();
  }
  // With no <script type="isodata"> left in it, preact-iso's hydrate renders instead.
  hydrate(
    <I18nProvider initial={lang}>
      <App />
    </I18nProvider>,
    root,
  );
}
