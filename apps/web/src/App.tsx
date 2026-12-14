import { HANDOFF_PAGE } from "@fidant/protocol";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { LiveDot } from "#components/icons";
import { buttonVariants } from "#components/ui/button";
import { Footer } from "./components/Footer.tsx";
import { Header, LocalhostBar } from "./components/Header.tsx";
import { Link, TextLink } from "./components/Link.tsx";
import { Page } from "./components/layout.tsx";
import { Lede, Problem } from "./components/text.tsx";
import { useI18n } from "./i18n/I18n.tsx";
import { barePath, type Lang, localizedPath } from "./i18n/language.ts";
import type { Messages } from "./i18n/site-en.ts";
import { loadSiteParts, loadTechnical, technicalText } from "./i18n/texts.ts";
import { sendFragment } from "./lib/chat.ts";
import { faviconHref, overallStatus, type TransferStatus } from "./lib/favicon.ts";
import { glideTo } from "./lib/navigate.ts";
import type { Route } from "./lib/routes.ts";
import { heldStatus, type SendReport } from "./lib/send-lock.ts";
import {
  builtTargetKeys,
  POSTS_PER_TARGET,
  postToSlack,
  type SlackTarget,
  slackPostText,
  slackTarget,
} from "./lib/slack-target.ts";
import { CliPage } from "./pages/apps/CliPage.tsx";
import { SlackPage } from "./pages/apps/SlackPage.tsx";
import type { HowPage } from "./pages/how/HowPage.tsx";
import { DETAILS, DOC_PAGE, howStep } from "./pages/how/step-list.ts";
import { InfoPage } from "./pages/info/InfoPage.tsx";
import { LandingPage } from "./pages/landing/LandingPage.tsx";
import { PrivacyPage } from "./pages/privacy/PrivacyPage.tsx";
import type { ReceivePage, ReceivePreview } from "./pages/receive/ReceivePage.tsx";
import type { RequestPage, RequestPreview } from "./pages/request/RequestPage.tsx";
import type { ChatPost } from "./pages/send/RecipientList.tsx";
import type { SendPage, SendPreview } from "./pages/send/SendPage.tsx";
import type { SubmitPage, SubmitPreview } from "./pages/submit/SubmitPage.tsx";
import { pageUrl, siteParts, technicalParts } from "./site-files.ts";
import { applyTheme, type Theme } from "./theme.ts";

function InsecurePage() {
  const { t } = useI18n();
  return (
    <Page>
      <Problem title={t.insecure.title} body={t.insecure.body} />
    </Page>
  );
}

function NotFoundPage() {
  const { t } = useI18n();
  return (
    <Page>
      <h1>{t.notFound.title}</h1>
      <Lede>{t.notFound.body}</Lede>
      <p>
        <TextLink href="/">{t.notFound.home}</TextLink>
      </p>
    </Page>
  );
}

const NAMED: ReadonlyArray<Route> = [
  "privacy",
  "how",
  "send",
  "about",
  "terms",
  "security",
  "apps",
  "request",
];

/** The route of a page's English path, as barePath returns it. */
export function routeOf(path: string): Route {
  // HANDOFF_PAGE, which released CLIs' `fidant browser` opens, shows the send page (0110 point 2).
  if (path === HANDOFF_PAGE || path === `${HANDOFF_PAGE}/`) {
    return "send";
  }
  if (/^\/apps\/cli\/?$/.test(path)) {
    return "cli";
  }
  if (/^\/apps\/slack\/?$/.test(path)) {
    return "slack";
  }
  if (/^\/apps\/slack\/installed\/?$/.test(path)) {
    return "slackInstalled";
  }
  if (/^\/apps\/slack\/not-installed\/?$/.test(path)) {
    return "slackNotInstalled";
  }
  const named = NAMED.find((name) => new RegExp(`^/${name}/?$`).test(path));
  if (named) {
    return named;
  }
  if (howStep(path) || DOC_PAGE.test(path)) {
    return "how";
  }
  if (path.startsWith("/r/")) {
    return "receive";
  }
  if (path.startsWith("/s/")) {
    return "submit";
  }
  return path === "/" ? "landing" : "notFound";
}

/** The title and lede of a docs page under /how that is no step, or undefined. Reads the technical text, so only for a /how path, once loadRoute has loaded it. */
function docPage(path: string, lang: Lang): { title: string; lede: string } | undefined {
  const page = /^\/how\/?$/.test(path) ? "intro" : DOC_PAGE.exec(path)?.[1];
  if (!page) {
    return undefined;
  }
  const how = technicalText(lang).how;
  if (page === "intro") {
    return how.intro;
  }
  if (page === "overview") {
    return how;
  }
  const detail = DETAILS.find(({ slug }) => slug === page);
  if (detail) {
    return how.detailPages[detail.slug];
  }
  return page === "send" || page === "request"
    ? how[page]
    : page === "slack" || page === "cli"
      ? how.docs[page]
      : undefined;
}

export function pageTitle(t: Messages, path: string, lang: Lang): string {
  const doc = docPage(path, lang);
  if (doc) {
    return `${doc.title} – Fidant`;
  }
  const step = howStep(path);
  return step
    ? `${technicalText(lang).how.sections[step.id].heading} – Fidant`
    : t.tabTitles[routeOf(path)];
}

export function pageDescription(t: Messages, path: string, lang: Lang): string {
  const doc = docPage(path, lang);
  if (doc) {
    return doc.lede;
  }
  const step = howStep(path);
  if (step) {
    const how = technicalText(lang).how;
    return how.sections[step.id].body[0] ?? how.lede;
  }
  const route = routeOf(path);
  if (route === "receive") {
    return t.preview.receiveDescription;
  }
  if (route === "submit") {
    return t.preview.submitDescription;
  }
  if (route === "notFound") {
    return t.notFound.body;
  }
  return route === "how" ? technicalText(lang).how.lede : t[route].lede;
}

/** The pages whose code is not in the main script, once loadRoute has loaded it. */
const pages: {
  send?: typeof SendPage;
  submit?: typeof SubmitPage;
  receive?: typeof ReceivePage;
  request?: typeof RequestPage;
  how?: typeof HowPage;
} = {};

/** Loads the code of a route's page, if the main script doesn't hold it, and its text that not every page loads. Without a path, all of that text. */
export async function loadRoute(route: Route, lang: Lang, path = ""): Promise<void> {
  // The transfer pages' and the info pages' text come only with them (siteParts).
  await Promise.all([
    loadSiteParts(lang, path === "" ? undefined : siteParts(path)),
    loadCode(route, lang, path),
  ]);
}

/** Loads the code of a route's page, if the main script doesn't hold it, and on /how the technical text. */
async function loadCode(route: Route, lang: Lang, path: string): Promise<void> {
  if (route === "send") {
    pages.send ??= (await import("./pages/send/SendPage.tsx")).SendPage;
  } else if (route === "submit") {
    pages.submit ??= (await import("./pages/submit/SubmitPage.tsx")).SubmitPage;
  } else if (route === "receive") {
    pages.receive ??= (await import("./pages/receive/ReceivePage.tsx")).ReceivePage;
  } else if (route === "request") {
    pages.request ??= (await import("./pages/request/RequestPage.tsx")).RequestPage;
  } else if (route === "how") {
    // The CLI's, the explorer's, the glossary's and the protection table's text come only with their own page. Without a path, with all.
    const parts = path === "" ? undefined : technicalParts(path);
    const [how] = await Promise.all([
      import("./pages/how/HowPage.tsx"),
      loadTechnical(lang, parts),
    ]);
    pages.how ??= how.HowPage;
  }
}

type Place = { path: string; hash: string };

/**
 * Navigation never reloads a page that holds a transfer (see `navigate`). The send, receive,
 * submit and request pages hold a transfer only in memory, so once opened they stay mounted, hidden
 * while another page shows.
 */
export function App({
  secure,
  theme: startTheme,
  prerender,
  preview,
}: {
  /** Web Crypto is available, so the send and receive pages can run. */
  secure: boolean;
  theme: Theme;
  /** Rendered at build time for this path: the send forms stay inert until the app takes over. */
  prerender?: string;
  /** The state each transfer page is put in. Only the dev panel (src/dev) passes it. */
  preview?: {
    send?: SendPreview;
    receive?: ReceivePreview;
    request?: RequestPreview;
    submit?: SubmitPreview;
  };
}) {
  const { t, lang } = useI18n();
  // The path, not just the route, so moving between /how steps renders the new step. On /how pages
  // the fragment too, so a link to an entry on the same page scrolls to it; on the send page only
  // `#secret`, which opens the secret box (0110); elsewhere the fragment can be a decryption key,
  // so it stays out.
  // A new object on every navigation, so following a link to the anchor already in the address
  // still scrolls to it.
  const where = (): Place => {
    const path = barePath(location.pathname);
    const route = routeOf(path);
    const hash =
      route === "how"
        ? location.hash
        : route === "send" && sendFragment(location.hash).item === "secret"
          ? "#secret"
          : "";
    return { path, hash };
  };
  const [place, setPlace] = useState<Place>(() =>
    prerender === undefined ? where() : { path: prerender, hash: "" },
  );
  // Read once at load, apart from `where`, which keeps fragments out: it holds after the address drops it.
  const [chat] = useState(() => {
    const loaded = routeOf(place.path);
    return prerender === undefined && loaded === "send" ? sendFragment(location.hash).chat : "";
  });
  // One target and its five posts (decision 0032).
  const [target, setTarget] = useState<SlackTarget | undefined>(undefined);
  const [posts, setPosts] = useState(0);
  const postsSent = useRef(0);
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (chat) {
      slackTarget(chat, builtTargetKeys(), Date.now()).then(setTarget);
    }
  }, []);
  useEffect(() => {
    if (target) {
      const timer = setTimeout(() => setExpired(true), target.until - Date.now());
      return () => clearTimeout(timer);
    }
  }, [target]);
  const post: ChatPost | undefined = target && {
    where: `#${target.channel} (${target.team}.slack.com)`,
    channel: `#${target.channel}`,
    workspace: `${target.team}.slack.com`,
    open: !expired && posts < POSTS_PER_TARGET,
    send: (text, lead) => {
      if (Date.now() >= target.until) {
        setExpired(true);
        return undefined;
      }
      if (postsSent.current >= POSTS_PER_TARGET) {
        return undefined;
      }
      postsSent.current += 1;
      setPosts(postsSent.current);
      return postToSlack(target, slackPostText(target, lead, text));
    },
  };
  const [theme, setTheme] = useState(startTheme);
  const chooseTheme = (next: Theme) => {
    applyTheme(next);
    setTheme(next);
  };
  const kept = useRef(new Set<Route>());
  // Counts moves, so a load that finishes after a later move doesn't override it.
  const pops = useRef(0);
  const shown = useRef("");
  // The send page is the only writer of its report (lib/send-lock.ts): App never sets a status.
  const [sendReport, setSendReport] = useState<SendReport>({ status: "idle", newSend: 0 });
  const [receiveStatus, setReceiveStatus] = useState<TransferStatus>("idle");
  // "active" from the moment the request page holds a request until its file has arrived: closing the tab loses the request.
  const [requestStatus, setRequestStatus] = useState<TransferStatus>("idle");
  // Whether each page's step 3 is its open step: the menu's live dot shows only from then on.
  const [sendSeen, setSendSeen] = useState(false);
  const [requestSeen, setRequestSeen] = useState(false);
  // The submit page (a request link's /s/ page): the request's form says what it takes (decision 0107).
  const [submitStatus, setSubmitStatus] = useState<TransferStatus>("idle");
  // "Send a new file or secret": `count` is bumped each time, so the send page clears itself and a
  // report from before it reads as idle. `at` is the place it opens the page on; any later
  // navigation makes a new place, so the page no longer counts as opened by it.
  const [newSend, setNewSend] = useState<{ count: number; at: Place | undefined }>({
    count: 0,
    at: undefined,
  });
  const sendStatus = heldStatus(sendReport, newSend.count);
  const sendOpen = sendStatus === "active";
  const receiveOpen = receiveStatus === "active";
  const requestOpen = requestStatus === "active";
  const submitOpen = submitStatus === "active";
  const path = place.path;
  const route = routeOf(path);
  // Offered once every link of the send has delivered: clears the send page and opens it.
  const startNewSend = () => {
    if (sendStatus === "active") {
      return;
    }
    let at = place;
    if (route !== "send") {
      history.pushState(null, "", localizedPath("/send", lang) + chat);
      at = where();
      pops.current++;
      setPlace(at);
    }
    setNewSend((last) => ({ count: last.count + 1, at }));
  };
  // Without Web Crypto the send, receive, submit and request pages show only the secure-connection screen.
  const holdsTransfer =
    route === "send" || route === "receive" || route === "submit" || route === "request";
  const insecureShown = !secure && holdsTransfer;
  const icon = insecureShown
    ? "insecure"
    : overallStatus([sendStatus, receiveStatus, submitStatus, requestStatus]);
  useEffect(() => {
    document
      .querySelector('link[rel="icon"][type="image/svg+xml"]')
      ?.setAttribute("href", faviconHref(icon, theme));
  }, [icon, theme]);
  // Holds the key, so it stays out of the DOM: the link back shows only the path.
  const receiveUrl = useRef("");
  // The request link's path and key, for the submit page, which parses it in its own chunk.
  const submitUrl = useRef("");
  const away =
    sendOpen && route !== "send"
      ? "send"
      : receiveOpen && route !== "receive"
        ? "receive"
        : submitOpen && route !== "submit"
          ? "submit"
          : requestOpen && route !== "request"
            ? "request"
            : undefined;
  // Passive, so it runs after SendPage strips the handoff token from the address.
  useEffect(() => {
    shown.current = location.href;
  }, [place]);
  // Before paint, so a load that fails just after a switch restores the address in the new language.
  useLayoutEffect(() => {
    if (!shown.current) {
      return;
    }
    const at = new URL(shown.current);
    at.pathname = localizedPath(at.pathname, lang);
    shown.current = at.href;
  }, [lang]);
  useLayoutEffect(() => {
    // Back or forward to an entry made before a language switch shows the page in the current language.
    const onPop = (event: PopStateEvent) => {
      const current = localizedPath(location.pathname, lang);
      if (current !== location.pathname) {
        history.replaceState(history.state, "", current + location.search + location.hash);
      }
      // The page shown stays until the next one's code loads, or the address loads in full or is restored; the last move wins.
      // Back or Forward (a trusted event; `navigate` dispatches an untrusted one for a link) never
      // opens the secret box, so a file picked since stays (0110).
      const at = where();
      const next = event.isTrusted && routeOf(at.path) === "send" ? { ...at, hash: "" } : at;
      const pop = ++pops.current;
      loadRoute(routeOf(next.path), lang, next.path).then(
        () => pop === pops.current && setPlace(next),
        () => {
          if (pop !== pops.current) {
            return;
          }
          // A kept page may hold a transfer or a shown secret that a reload would drop; without Web Crypto none mounts.
          if (!secure || kept.current.size === 0) {
            location.reload();
          } else {
            history.replaceState(history.state, "", shown.current);
          }
        },
      );
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, [lang, secure]);

  useEffect(() => {
    document.title = insecureShown ? t.tabTitles.insecure : pageTitle(t, path, lang);
    const description = pageDescription(t, path, lang);
    document.querySelector('meta[name="description"]')?.setAttribute("content", description);
    if (route !== "receive" && route !== "submit" && route !== "notFound") {
      const set = (selector: string, to: Lang) =>
        document.querySelector(selector)?.setAttribute("href", pageUrl(path, to));
      set('link[rel="canonical"]', lang);
      set('link[rel="alternate"][hreflang="en"]', "en");
      set('link[rel="alternate"][hreflang="sv"]', "sv");
      set('link[rel="alternate"][hreflang="x-default"]', "en");
    }
  }, [path, route, t, lang, insecureShown]);

  // A page change hides the focused link, so focus moves to the new page's or section's heading.
  const firstRoute = useRef(true);
  useEffect(() => {
    // This effect reads the fragment only on /how; elsewhere it can be a decryption key.
    const named =
      routeOf(barePath(location.pathname)) === "how" && location.hash
        ? document.getElementById(location.hash.slice(1))
        : null;
    // The send and request pages glide to their open step, so their menu link leads back to the work.
    // A fragment such as #secret can make the page take focus itself, so the glide stays out of its way.
    const steps =
      (route === "send" || route === "request") && !place.hash
        ? document.querySelectorAll<HTMLElement>("main:not([hidden] *) [data-step]")
        : [];
    const step = named ? undefined : steps[steps.length - 1];
    const target = named?.closest<HTMLElement>("main:not([hidden] *) section") ?? step ?? null;
    if (step) {
      glideTo(step);
    } else {
      target?.scrollIntoView();
    }
    if (firstRoute.current) {
      firstRoute.current = false;
      return;
    }
    const heading =
      target?.querySelector<HTMLElement>("h2") ??
      document.querySelector<HTMLElement>("main:not([hidden] *) h1");
    if (!heading) {
      return;
    }
    heading.tabIndex = -1;
    heading.focus({ preventScroll: target !== null });
  }, [place]);

  if (holdsTransfer) {
    kept.current.add(route);
  }
  if (route === "receive" && !receiveUrl.current) {
    receiveUrl.current = location.pathname + location.hash;
  }
  if (route === "submit" && !submitUrl.current) {
    submitUrl.current = location.pathname + location.hash;
  }
  const { send: Send, submit: Submit, receive: Receive, request: Requester, how: How } = pages;
  return (
    <div class="flex min-h-dvh flex-col has-[[data-bottom-bar]:not([hidden]_*)]:pb-24 has-[[data-page-bar]:not([hidden]_*)]:has-[[data-pill]]:pb-40 has-[[data-page-bar]:not([hidden]_*)]:[&_[data-pill-wrap]]:bottom-20">
      <LocalhostBar />
      <Header
        current={route}
        live={{ send: sendOpen && sendSeen, request: requestOpen && requestSeen }}
      />
      {/* From lg, an open traces panel (TraceDrawer) sits in the slot beside the pages, in the
          page's flow above the footer. The pages run under it only as far as their column must to clear
          it (styles.css), so on a wide enough screen the column stays where it was. */}
      <div class="flex-1 lg:flex">
        <div class="min-w-0 lg:flex-1">
          {route === "landing" && <LandingPage />}
          {/* The privacy page uses no crypto, so it opens even without a secure connection. */}
          {route === "privacy" && <PrivacyPage />}
          {route === "how" && How && <How path={path} />}
          {route === "cli" && <CliPage />}
          {(route === "about" || route === "terms" || route === "security" || route === "apps") && (
            <InfoPage page={route} />
          )}
          {(route === "slack" || route === "slackInstalled" || route === "slackNotInstalled") && (
            <SlackPage page={route} />
          )}
          {route === "notFound" && <NotFoundPage />}
          {insecureShown && <InsecurePage />}
          {secure && kept.current.has("receive") && Receive && (
            <div id="receive" hidden={route !== "receive"}>
              <Receive
                onStatus={setReceiveStatus}
                preview={preview?.receive}
                shown={route === "receive"}
              />
            </div>
          )}
          {secure && kept.current.has("request") && Requester && (
            <div hidden={route !== "request"} inert={prerender !== undefined}>
              <Requester
                onStatus={setRequestStatus}
                onSeen={setRequestSeen}
                preview={preview?.request}
                shown={route === "request"}
              />
            </div>
          )}
          {secure && kept.current.has("submit") && Submit && (
            <div hidden={route !== "submit"}>
              <Submit
                request={submitUrl.current}
                onStatus={setSubmitStatus}
                preview={preview?.submit}
                shown={route === "submit"}
              />
            </div>
          )}
          {secure && kept.current.has("send") && Send && (
            <div hidden={route !== "send"} inert={prerender !== undefined}>
              <Send
                secret={place.hash === "#secret" ? place : undefined}
                chat={chat}
                post={post}
                onStatus={setSendReport}
                onSeen={setSendSeen}
                newSend={{ count: newSend.count, opens: newSend.at === place }}
                onNewSend={startNewSend}
                preview={preview?.send}
                shown={route === "send"}
              />
            </div>
          )}
        </div>
        <div
          id="traces-slot"
          class="hidden overflow-x-clip lg:w-[24rem] lg:flex-none lg:has-[>*]:block"
        />
      </div>
      <Footer theme={theme} onTheme={chooseTheme} />
      <div
        role="status"
        data-pill-wrap
        class="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4"
      >
        {away && (
          <div
            data-bottom-bar
            data-pill
            class="pointer-events-auto flex items-center gap-3 rounded-full border border-border bg-popover/90 py-1.5 pr-1.5 pl-4 text-sm text-popover-foreground shadow-xl backdrop-blur-xl animate-in fade-in slide-in-from-bottom-4"
          >
            <LiveDot />
            <span>{t.openTransfer[away]}</span>
            <Link
              href={
                away === "receive"
                  ? (receiveUrl.current.split("#")[0] ?? "")
                  : away === "submit"
                    ? (submitUrl.current.split("#")[0] ?? "")
                    : away === "request"
                      ? "/request"
                      : "/send"
              }
              to={
                away === "receive"
                  ? receiveUrl.current
                  : away === "submit"
                    ? submitUrl.current
                    : undefined
              }
              class={`${buttonVariants({ size: "sm" })} rounded-full`}
            >
              {t.openTransfer.back}
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
