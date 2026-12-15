// The React Router variant's routes, shared by the browser (main.tsx) and the build's prerender
// (prerender.tsx). Each page has an English and a Swedish route, from SWEDISH_PATHS.

import { useEffect, useRef } from "preact/hooks";
import {
  Outlet,
  type RouteObject,
  ScrollRestoration,
  useLocation,
  useNavigate,
  useRouteError,
} from "react-router";
import { useI18n } from "../../../../apps/web/src/i18n/I18n.tsx";
import { barePath, type Lang, localizedPath } from "../../../../apps/web/src/i18n/language.ts";
import { loadSiteParts } from "../../../../apps/web/src/i18n/texts.ts";
import { LandingPage } from "../../../../apps/web/src/pages/landing/LandingPage.tsx";
import { siteParts } from "../../../../apps/web/src/site-files.ts";
import { KeptPage } from "../kept.tsx";
import { Link } from "./Link.tsx";

/** What a failed page load needs to know: whether a page is kept, and the last address shown without an error (main.tsx keeps it). */
export const shown = { kept: false, href: "" };

function Layout() {
  const { lang, setLang } = useI18n();
  const where = useLocation();
  const navigate = useNavigate();
  const onSend = barePath(where.pathname) === "/send";
  const kept = useRef(false);
  if (onSend) {
    kept.current = shown.kept = true;
  }
  // I18nProvider's switch changes the address with history.replaceState, which React Router doesn't
  // see; Back to an entry made before a switch shows the old language's address. Either way the
  // router's location is the other language's, so move it to the current one in place.
  useEffect(() => {
    const local = localizedPath(where.pathname, lang);
    if (local !== where.pathname) {
      navigate(local + where.search + where.hash, {
        replace: true,
        preventScrollReset: true,
        state: where.state,
      });
    }
  }, [lang, where]);
  return (
    <>
      <nav>
        <Link href="/">Home</Link> · <Link href="/apps/slack">Slack</Link> ·{" "}
        <Link href="/send">Fake transfer</Link> ·{" "}
        <button type="button" id="switch-lang" onClick={() => setLang(lang === "en" ? "sv" : "en")}>
          {lang === "en" ? "Svenska" : "English"}
        </button>
      </nav>
      <Outlet />
      {kept.current && (
        <div hidden={!onSend}>
          <KeptPage />
        </div>
      )}
      <ScrollRestoration />
    </>
  );
}

/**
 * A page whose code failed to load: reload, unless a kept page holds a transfer a reload would
 * drop; then go back to the address shown before, as App.tsx's onPop does.
 */
// ponytail: any route error counts as a failed load, as App.tsx's loadRoute catch; a render error would reload too.
function PageError() {
  const error = useRouteError();
  const navigate = useNavigate();
  useEffect(() => {
    if (!shown.kept) {
      location.reload();
    } else if (shown.href) {
      navigate(shown.href, { replace: true, preventScrollReset: true });
    }
  }, [error]);
  return null;
}

/** The Slack page's code and its text, in its own chunk, loaded when its route first matches. */
function slackPage(lang: Lang) {
  return async () => {
    const [{ SlackPage }] = await Promise.all([
      import("../../../../apps/web/src/pages/apps/SlackPage.tsx"),
      loadSiteParts(lang, siteParts("/apps/slack")),
    ]);
    return { Component: () => <SlackPage page="slack" /> };
  };
}

export const routes: RouteObject[] = [
  {
    Component: Layout,
    children: [
      {
        errorElement: <PageError />,
        children: (["en", "sv"] as const).flatMap((lang): RouteObject[] => [
          { path: localizedPath("/", lang), Component: LandingPage },
          { path: localizedPath("/apps/slack", lang), lazy: slackPage(lang) },
          // The kept page renders in Layout, outside the outlet.
          { path: localizedPath("/send", lang), element: null },
        ]),
      },
    ],
  },
];
