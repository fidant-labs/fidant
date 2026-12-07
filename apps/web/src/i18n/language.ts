// Which language the page shows: chosen in this browser, and named by the page's path (/sv for Swedish).

import { SLACK_INSTALLED_PAGE, SLACK_NOT_INSTALLED_PAGE } from "@fidant/protocol";

export type Lang = "sv" | "en";

/** Each language's own name, so people find theirs whatever language is showing. */
export const LANGUAGE_NAMES: Record<Lang, string> = { sv: "Svenska", en: "English" };

const STORAGE_KEY = "lang";

/** A stored choice wins; otherwise Swedish for a Swedish browser, English for the rest. */
export function pickLanguage(stored: string | null, browser: string): Lang {
  if (stored === "sv" || stored === "en") {
    return stored;
  }
  return /^sv\b/i.test(browser) ? "sv" : "en";
}

function initialLanguage(): Lang {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(STORAGE_KEY);
  } catch {
    // Storage blocked (private mode, site data off): fall back to the browser language.
  }
  return pickLanguage(stored, navigator.language);
}

export function rememberLanguage(lang: Lang) {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Not remembered, but the switch still applies to this page.
  }
}

const SV_PREFIX = /^\/sv(?=\/|$)/;

/** Each public page's Swedish address after /sv, by its English path. The Swedish front page is /sv. */
export const SWEDISH_PATHS: Readonly<Record<string, string>> = {
  "/send": "/skicka",
  "/send/file": "/skicka/fil",
  "/send/secret": "/skicka/hemlighet",
  "/how": "/hur",
  "/how/send": "/hur/skicka",
  "/how/request": "/hur/be-om",
  "/how/overview": "/hur/oversikt",
  "/how/architecture": "/hur/arkitektur",
  "/how/sharing-secrets": "/hur/dela-hemligheter",
  "/how/keys": "/hur/nycklar",
  "/how/recipients": "/hur/mottagare",
  "/how/connecting": "/hur/uppkoppling",
  "/how/routes": "/hur/vagar",
  "/how/relaying": "/hur/anvanda-relaet",
  "/how/risks": "/hur/risker",
  "/how/slack": "/hur/slack",
  "/how/cli": "/hur/cli",
  "/how/file": "/hur/filen",
  "/how/secret": "/hur/hemligheten",
  "/how/encryption": "/hur/kryptering",
  "/how/link": "/hur/lanken",
  "/how/connect": "/hur/anslutning",
  "/how/direct": "/hur/direkt",
  "/how/relay": "/hur/relaet",
  "/how/transfer": "/hur/overforing",
  "/how/verification": "/hur/kontroll",
  "/how/masking": "/hur/maskering",
  "/how/traces": "/hur/spar",
  "/how/protection": "/hur/skydd",
  "/how/tech": "/hur/ordlista",
  "/about": "/om",
  "/privacy": "/integritet",
  "/security": "/sakerhet",
  "/terms": "/villkor",
  "/apps": "/appar",
  "/apps/cli": "/appar/cli",
  "/apps/slack": "/appar/slack",
  [SLACK_INSTALLED_PAGE]: "/appar/slack/installerad",
  [SLACK_NOT_INSTALLED_PAGE]: "/appar/slack/inte-installerad",
  // The Request a file page keeps its short address in Swedish: a request link starts with it.
  "/a": "/a",
};

const ENGLISH_PATHS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(SWEDISH_PATHS).map(([english, swedish]) => [swedish, english]),
);

const withoutSlash = (path: string) => (/[^/]\/$/.test(path) ? path.slice(0, -1) : path);

/** The English path of a page: /sv/sakerhet is /security, /sv is /. Any other path comes back unchanged. */
export function barePath(path: string): string {
  if (!SV_PREFIX.test(path)) {
    return path;
  }
  const swedish = withoutSlash(path.slice(3) || "/");
  return swedish === "/" ? "/" : (ENGLISH_PATHS[swedish] ?? path);
}

/** The same page in `lang`, keeping any query and anchor. A path that is no page, such as a receive link, comes back unchanged. */
export function localizedPath(path: string, lang: Lang): string {
  const cut = path.search(/[?#]/);
  const suffix = cut < 0 ? "" : path.slice(cut);
  const english = withoutSlash(barePath(cut < 0 ? path : path.slice(0, cut)));
  if (english === "/") {
    return (lang === "sv" ? "/sv" : "/") + suffix;
  }
  const swedish = SWEDISH_PATHS[english];
  if (swedish === undefined) {
    return path;
  }
  return (lang === "sv" ? `/sv${swedish}` : english) + suffix;
}

/** The language a path names, or undefined for a receive link, whose language is picked as before. */
export function pathLanguage(path: string): Lang | undefined {
  if (path.startsWith("/r/")) {
    return undefined;
  }
  return SV_PREFIX.test(path) ? "sv" : "en";
}

export function startLanguage(path: string): Lang {
  return pathLanguage(path) ?? initialLanguage();
}
