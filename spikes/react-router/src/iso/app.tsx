// The preact-iso variant's app, shared by the browser (main.tsx) and the build's prerender
// (prerender.tsx). Each page has an English and a Swedish route, from SWEDISH_PATHS. The pages use
// apps/web's own Link, whose navigate() moves preact-iso through a popstate event.

import { useRef } from "preact/hooks";
import { LocationProvider, lazy, Route, Router, useLocation } from "preact-iso";
import { Link } from "../../../../apps/web/src/components/Link.tsx";
import { useI18n } from "../../../../apps/web/src/i18n/I18n.tsx";
import { barePath, localizedPath, pathLanguage } from "../../../../apps/web/src/i18n/language.ts";
import { loadSiteParts } from "../../../../apps/web/src/i18n/texts.ts";
import { LandingPage } from "../../../../apps/web/src/pages/landing/LandingPage.tsx";
import { siteParts } from "../../../../apps/web/src/site-files.ts";
import { KeptPage } from "../kept.tsx";

/** What a failed page load needs to know: whether a page is kept, and the last address shown (main.tsx starts it). */
export const shown = { kept: false, href: "" };

/**
 * A page whose code failed to load: reload, unless a kept page holds a transfer a reload would
 * drop; then go back to the address shown before, as App.tsx's onPop does. A page that fails on the
 * first load stays as it is, or each reload would fail again.
 */
function pageFailed() {
  if (shown.href === location.href) {
    return;
  }
  if (!shown.kept) {
    location.reload();
  } else {
    history.replaceState(history.state, "", shown.href);
    dispatchEvent(new PopStateEvent("popstate"));
  }
}

/**
 * The Slack page's code and its text in the address's language, in its own chunk. A failed load is
 * handled here: preact-iso's ErrorBoundary never sees it, as Router and lazy wait on the rejected
 * promise with `then` alone.
 */
const SlackPage = lazy(() =>
  Promise.all([
    import("../../../../apps/web/src/pages/apps/SlackPage.tsx"),
    loadSiteParts(pathLanguage(location.pathname) ?? "en", siteParts("/apps/slack")),
  ]).then(
    ([page]) =>
      () => <page.SlackPage page="slack" />,
    (error: unknown) => {
      pageFailed();
      throw error;
    },
  ),
);

// The kept page renders in Layout, outside the Router.
const Nothing = () => null;

const routes = (["en", "sv"] as const).flatMap((lang) => [
  <Route key={`${lang}/`} path={localizedPath("/", lang)} component={LandingPage} />,
  <Route key={`${lang}/slack`} path={localizedPath("/apps/slack", lang)} component={SlackPage} />,
  <Route key={`${lang}/send`} path={localizedPath("/send", lang)} component={Nothing} />,
]);

function Layout() {
  const { lang, setLang } = useI18n();
  const { path } = useLocation();
  const onSend = barePath(path) === "/send";
  const kept = useRef(false);
  if (onSend) {
    kept.current = shown.kept = true;
  }
  return (
    <>
      <nav>
        <Link href="/">Home</Link> · <Link href="/apps/slack">Slack</Link> ·{" "}
        <Link href="/send">Fake transfer</Link> ·{" "}
        <button type="button" id="switch-lang" onClick={() => setLang(lang === "en" ? "sv" : "en")}>
          {lang === "en" ? "Svenska" : "English"}
        </button>
      </nav>
      <Router
        onRouteChange={() => {
          shown.href = location.href;
        }}
      >
        {routes}
      </Router>
      {kept.current && (
        <div hidden={!onSend}>
          <KeptPage />
        </div>
      )}
    </>
  );
}

// ponytail: scope that matches no href turns off preact-iso's own click handler; apps/web's Link
// already navigates, and the handler would push a second entry, with `href` instead of `to`.
const NO_LINKS = /(?!)/;

export function App() {
  return (
    <LocationProvider scope={NO_LINKS}>
      <Layout />
    </LocationProvider>
  );
}
