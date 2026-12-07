import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { buttonVariants } from "#components/ui/button";
import { CliPage } from "./cli/CliPage.tsx";
import type { HowPage } from "./how/HowPage.tsx";
import { DETAILS, DOC_PAGE, howStep } from "./how/step-list.ts";
import { useI18n } from "./i18n/I18n.tsx";
import { barePath, type Lang, localizedPath } from "./i18n/language.ts";
import type { Messages } from "./i18n/site-en.ts";
import { loadSiteParts, loadTechnical, technicalText } from "./i18n/texts.ts";
import { InfoPage } from "./info/InfoPage.tsx";
import { LandingPage } from "./landing/LandingPage.tsx";
import { chatMarker } from "./lib/chat.ts";
import { faviconHref, overallStatus, type TransferStatus } from "./lib/favicon.ts";
import {
  heldStatus,
  type SendMode,
  type SendReport,
  sendLock,
  sendRoute,
} from "./lib/send-lock.ts";
import {
  builtTargetKeys,
  POSTS_PER_TARGET,
  postToSlack,
  type SlackTarget,
  slackPostText,
  slackTarget,
} from "./lib/slack-target.ts";
import { PrivacyPage } from "./privacy/PrivacyPage.tsx";
import type { ReceivePage, ReceivePreview } from "./receive/ReceivePage.tsx";
import type { RequestPage } from "./request/RequestPage.tsx";
import type { ChatPost } from "./send/RecipientList.tsx";
import type { SendPage, SendPreview } from "./send/SendPage.tsx";
import { pageUrl, siteParts, technicalParts } from "./site-files.ts";
import { SlackPage } from "./slack/SlackPage.tsx";
import { applyTheme, type Theme } from "./theme.ts";
import {
  FILE_HREF,
  Footer,
  Header,
  Link,
  LiveDot,
  LocalhostBar,
  lede,
  Page,
  Problem,
  type Route,
  redirectLinks,
  SECRET_HREF,
} from "./ui.tsx";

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
      <p class={lede}>{t.notFound.body}</p>
      <p>
        <Link href="/" class="font-medium underline underline-offset-4">
          {t.notFound.home}
        </Link>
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
  if (/^\/send\/secret\/?$/.test(path)) {
    return "secret";
  }
  if (/^\/send\/file\/?$/.test(path)) {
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

/** Loads the code of a route's page, if the main script doesn't hold it, and on /how the technical text. Both send modes and the submit page share it. */
async function loadCode(route: Route, lang: Lang, path: string): Promise<void> {
  if (route === "send" || route === "secret" || route === "submit") {
    pages.send ??= (await import("./send/SendPage.tsx")).SendPage;
  } else if (route === "receive") {
    pages.receive ??= (await import("./receive/ReceivePage.tsx")).ReceivePage;
  } else if (route === "request") {
    pages.request ??= (await import("./request/RequestPage.tsx")).RequestPage;
  } else if (route === "how") {
    // The CLI's, the explorer's, the glossary's and the protection table's text come only with their own page. Without a path, with all.
    const parts = path === "" ? undefined : technicalParts(path);
    const [how] = await Promise.all([import("./how/HowPage.tsx"), loadTechnical(lang, parts)]);
    pages.how ??= how.HowPage;
  }
}

type Place = { path: string; hash: string };

/** The submit page never clears for a new send: its request link is used once. */
const NO_NEW_SEND = { count: 0, opens: false };
const noNewSend = () => {};

/**
 * Navigation never reloads a page that holds a transfer (see `navigate`). The send, secret,
 * receive and request pages hold a transfer only in memory, so once opened they stay mounted, hidden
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
    secret?: SendPreview;
    receive?: ReceivePreview;
    request?: ReceivePreview;
    /** The send mode whose state was picked last: it shows even while the other mode holds a send. */
    pinned?: SendMode | undefined;
  };
}) {
  const { t, lang } = useI18n();
  // The path, not just the route, so moving between /how steps renders the new step. On /how pages
  // the fragment too, so a link to an entry on the same page scrolls to it; elsewhere the fragment
  // can be a decryption key, so it stays out.
  // A new object on every navigation, so following a link to the anchor already in the address
  // still scrolls to it.
  const where = (): Place => {
    let path = barePath(location.pathname);
    const mode = new URLSearchParams(location.search).get("mode");
    if (routeOf(path) === "send" && mode !== null) {
      // The send page's old addresses named the mode in the query.
      path = mode === "secret" ? SECRET_HREF : FILE_HREF;
      history.replaceState(history.state, "", localizedPath(path, lang) + location.hash);
    }
    return { path, hash: routeOf(path) === "how" ? location.hash : "" };
  };
  const [place, setPlace] = useState<Place>(() =>
    prerender === undefined ? where() : { path: prerender, hash: "" },
  );
  // Read once at load, apart from `where`, which keeps fragments out: it holds after the address drops it.
  const [chat] = useState(() => {
    const loaded = routeOf(place.path);
    return prerender === undefined && (loaded === "send" || loaded === "secret")
      ? chatMarker(location.hash)
      : "";
  });
  // Both modes share one target and its five posts (decision 0032).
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
  // Each send page is the only writer of its report (lib/send-lock.ts): App never sets a status.
  const [sendReport, setSendReport] = useState<SendReport>({ status: "idle", newSend: 0 });
  const [secretReport, setSecretReport] = useState<SendReport>({ status: "idle", newSend: 0 });
  const [receiveStatus, setReceiveStatus] = useState<TransferStatus>("idle");
  // "active" from the moment the request page holds a request until its file has arrived: closing the tab loses the request.
  const [requestStatus, setRequestStatus] = useState<TransferStatus>("idle");
  // The submit page (a request link's /s/ page) in file or secret mode. Switching remounts it.
  const [submitStatus, setSubmitStatus] = useState<TransferStatus>("idle");
  const [submitKind, setSubmitKind] = useState<"file" | "text">("file");
  const onSubmitStatus = useCallback((report: SendReport) => setSubmitStatus(report.status), []);
  // "Send a new file or secret": `count` is bumped each time, so each send page clears itself and a
  // report from before it reads as idle. `opens` is the mode it opens and `at` the place it opens
  // it on; any later navigation makes a new place, so that page no longer counts as opened by it.
  const [newSend, setNewSend] = useState<{
    count: number;
    opens: SendMode;
    at: Place | undefined;
  }>({ count: 0, opens: "send", at: undefined });
  const sendStatus = heldStatus(sendReport, newSend.count);
  const secretStatus = heldStatus(secretReport, newSend.count);
  const sendOpen = sendStatus === "active";
  const secretOpen = secretStatus === "active";
  const receiveOpen = receiveStatus === "active";
  const requestOpen = requestStatus === "active";
  const submitOpen = submitStatus === "active";
  // One send at a time (lib/send-lock.ts): computed here once, for the address, the header and both
  // pages. It holds until a finished send is cleared; the header's live dot shows only while one is on
  // its way.
  const lock = sendLock({ send: sendStatus, secret: secretStatus });
  /** The path an English path shows under the lock. */
  const locked = (to: string) => {
    const shown = routeOf(to);
    if (shown !== "send" && shown !== "secret") {
      return to;
    }
    const routed = sendRoute(shown, lock, preview?.pinned);
    return routed === shown ? to : routed === "send" ? FILE_HREF : SECRET_HREF;
  };
  const path = locked(place.path);
  const route = routeOf(path);
  // How many times the lock has led to the send it holds, from a link or from Back and Forward, so
  // each time is announced, not just the first.
  const [rerouted, setRerouted] = useState(0);
  // A lock that ends starts the count over, so the next send announces nothing until it redirects.
  useEffect(() => {
    if (lock === undefined) {
      setRerouted(0);
    }
  }, [lock]);
  // A link into the mode that isn't open leads to the open one before its history entry is made,
  // so following it from that page adds no second entry for the same page.
  useLayoutEffect(() => {
    redirectLinks((href) => {
      const target = new URL(href, location.href);
      const bare = barePath(target.pathname);
      const to = locked(bare);
      if (to === bare) {
        return href;
      }
      setRerouted((n) => n + 1);
      return route === routeOf(to) ? location.href : localizedPath(to, lang) + chat;
    });
    return () => redirectLinks((href) => href);
  }, [lock, route, lang, preview?.pinned]);
  // Before paint, so the address never shows the mode that didn't open.
  useLayoutEffect(() => {
    if (path !== place.path) {
      history.replaceState(history.state, "", localizedPath(path, lang) + chat);
      pops.current++;
      setPlace(where());
      setRerouted((n) => n + 1);
    }
  }, [path, place]);
  // Offered once every link of the held send has delivered: clears both send pages and opens file
  // mode. Bumping the count makes both pages' reports read as idle, so the lock ends in the same
  // render that shows the file page.
  const startNewSend = () => {
    if (sendStatus === "active" || secretStatus === "active") {
      return;
    }
    let at = place;
    if (route !== "send") {
      // Past navigate(): its link rule still holds the lock that this render ends.
      history.pushState(null, "", localizedPath(FILE_HREF, lang) + chat);
      at = where();
      pops.current++;
      setPlace(at);
    }
    setNewSend((last) => ({ count: last.count + 1, opens: "send", at }));
  };
  // Without Web Crypto the send, secret, receive, submit and request pages show only the secure-connection screen.
  const holdsTransfer =
    route === "send" ||
    route === "secret" ||
    route === "receive" ||
    route === "submit" ||
    route === "request";
  const insecureShown = !secure && holdsTransfer;
  const icon = insecureShown
    ? "insecure"
    : overallStatus([sendStatus, secretStatus, receiveStatus, submitStatus, requestStatus]);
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
      : secretOpen && route !== "secret"
        ? "secret"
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
    const onPop = () => {
      const current = localizedPath(location.pathname, lang);
      if (current !== location.pathname) {
        history.replaceState(history.state, "", current + location.search + location.hash);
      }
      // The page shown stays until the next one's code loads, or the address loads in full or is restored; the last move wins.
      const next = where();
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
    const target = named?.closest<HTMLElement>("main:not([hidden] *) section") ?? null;
    target?.scrollIntoView();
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
  const { send: Send, receive: Receive, request: Requester, how: How } = pages;
  return (
    <div class="flex min-h-dvh flex-col has-[[data-bottom-bar]:not([hidden]_*)]:pb-24 has-[[data-page-bar]:not([hidden]_*)]:has-[[data-pill]]:pb-40 has-[[data-page-bar]:not([hidden]_*)]:[&_[data-pill-wrap]]:bottom-20">
      <LocalhostBar />
      <Header current={route} lock={lock} live={sendOpen || secretOpen} />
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
                preview={preview?.request}
                shown={route === "request"}
              />
            </div>
          )}
          {secure && kept.current.has("submit") && Send && (
            <div hidden={route !== "submit"}>
              <Send
                key={submitKind}
                kind={submitKind}
                request={submitUrl.current}
                onKind={setSubmitKind}
                chat=""
                locked={false}
                onStatus={onSubmitStatus}
                newSend={NO_NEW_SEND}
                onNewSend={noNewSend}
                shown={route === "submit"}
              />
            </div>
          )}
          {secure && kept.current.has("send") && Send && (
            <div hidden={route !== "send"} inert={prerender !== undefined}>
              <Send
                kind="file"
                chat={chat}
                post={post}
                locked={lock !== undefined}
                onStatus={setSendReport}
                newSend={{
                  count: newSend.count,
                  opens: newSend.opens === "send" && newSend.at === place,
                }}
                onNewSend={startNewSend}
                preview={preview?.send}
                shown={route === "send"}
              />
            </div>
          )}
          {secure && kept.current.has("secret") && Send && (
            <div hidden={route !== "secret"} inert={prerender !== undefined}>
              <Send
                kind="text"
                chat={chat}
                post={post}
                locked={lock !== undefined}
                onStatus={setSecretReport}
                newSend={{
                  count: newSend.count,
                  opens: newSend.opens === "secret" && newSend.at === place,
                }}
                onNewSend={startNewSend}
                preview={preview?.secret}
                shown={route === "secret"}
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
      {/* Someone who picked the other mode lands back on this send; say why instead of seeming to
          ignore the click. A new node each time, so a repeat is announced too. */}
      <p class="sr-only" role="status">
        {lock !== undefined && rerouted > 0 && <span key={rerouted}>{t.send.mode.locked}</span>}
      </p>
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
                    : away === "secret"
                      ? SECRET_HREF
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
