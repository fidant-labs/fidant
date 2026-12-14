// Renders a page of the React Router variant at build time (vite.config.ts), with no browser around.

import { renderToString } from "preact-render-to-string";
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from "react-router";
import { I18nProvider } from "../../../../apps/web/src/i18n/I18n.tsx";
import { pathLanguage } from "../../../../apps/web/src/i18n/language.ts";
import { loadLanguage } from "../../../../apps/web/src/i18n/texts.ts";
import { routes } from "./routes.tsx";

export async function renderPage(path: string): Promise<string> {
  const lang = pathLanguage(path) ?? "en";
  await loadLanguage(lang);
  const handler = createStaticHandler(routes);
  const context = await handler.query(new Request(new URL(path, "https://fidant.se")));
  if (context instanceof Response) {
    throw new Error(`renderPage: ${path} answered ${context.status}`);
  }
  const router = createStaticRouter(handler.dataRoutes, context);
  // No hydration data: the routes have no loaders, and its inline script is one more for the CSP.
  return renderToString(
    <I18nProvider initial={lang}>
      <StaticRouterProvider router={router} context={context} hydrate={false} />
    </I18nProvider>,
  );
}
