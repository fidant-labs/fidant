// The React Router variant: apps/web's landing and Slack pages on a data router, with the Slack
// page's code split out, scroll restored on Back and Forward, and a fake transfer page kept mounted.
// The build prerenders / and /apps/slack (prerender.tsx); the client hydrates those.

import { hydrate, render } from "preact";
import { createBrowserRouter, createPath, matchRoutes, RouterProvider } from "react-router";
import { I18nProvider } from "../../../../apps/web/src/i18n/I18n.tsx";
import { startLanguage } from "../../../../apps/web/src/i18n/language.ts";
import { loadLanguage } from "../../../../apps/web/src/i18n/texts.ts";
import { routes, shown } from "./routes.tsx";

const lang = startLanguage(location.pathname);
await loadLanguage(lang);
// Resolve the lazy routes this address matches first, so the first render matches the prerendered markup.
await Promise.all(
  (matchRoutes(routes, location) ?? []).map(async ({ route }) => {
    if (typeof route.lazy === "function") {
      Object.assign(route, await route.lazy());
      delete route.lazy;
    }
  }),
);

const router = createBrowserRouter(routes);
shown.href = createPath(router.state.location);
router.subscribe((state) => {
  if (state.navigation.state === "idle" && !state.errors) {
    shown.href = createPath(state.location);
  }
});

const root = document.getElementById("app");
if (root) {
  const app = (
    <I18nProvider initial={lang}>
      <RouterProvider router={router} />
    </I18nProvider>
  );
  // The preview server answers any address without a file of its own with the prerendered /.
  if (root.dataset.path === location.pathname) {
    hydrate(app, root);
  } else {
    root.replaceChildren();
    render(app, root);
  }
}
