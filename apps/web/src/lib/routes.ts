// The app's pages, and the link to the send page's secret box.

import { HANDOFF_PAGE, SLACK_INSTALLED_PAGE, SLACK_NOT_INSTALLED_PAGE } from "@fidant/protocol";
import { DETAILS, STEPS } from "../pages/how/step-list.ts";

export type Route =
  | "landing"
  | "send"
  | "privacy"
  | "how"
  | "receive"
  | "submit"
  | "request"
  | "about"
  | "terms"
  | "security"
  | "apps"
  | "cli"
  | "slack"
  | "slackInstalled"
  | "slackNotInstalled"
  | "notFound";

/** Every public page, by its English path, in the order of the sitemap and llms.txt. */
export const ROUTES: Readonly<Record<string, Route>> = {
  "/": "landing",
  "/send": "send",
  // HANDOFF_PAGE, which released CLIs' `fidant browser` opens: the same send page (0110 point 2).
  [HANDOFF_PAGE]: "send",
  "/how": "how",
  "/how/send": "how",
  "/how/request": "how",
  "/how/overview": "how",
  "/how/slack": "how",
  "/how/cli": "how",
  ...Object.fromEntries(STEPS.map((step) => [`/how/${step.slug}`, "how"])),
  ...Object.fromEntries(DETAILS.map((page) => [`/how/${page.slug}`, "how"])),
  "/about": "about",
  "/privacy": "privacy",
  "/security": "security",
  "/terms": "terms",
  "/apps": "apps",
  "/apps/cli": "cli",
  "/apps/slack": "slack",
  [SLACK_INSTALLED_PAGE]: "slackInstalled",
  [SLACK_NOT_INSTALLED_PAGE]: "slackNotInstalled",
  "/request": "request",
};

/** The route of a page's English path, as barePath returns it, with or without a trailing slash. */
export function routeOf(path: string): Route {
  const page = path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
  const route = Object.hasOwn(ROUTES, page) ? ROUTES[page] : undefined;
  if (route) {
    return route;
  }
  if (path.startsWith("/r/")) {
    return "receive";
  }
  return path.startsWith("/s/") ? "submit" : "notFound";
}

/** The send page with the secret box shown and focused (decision 0110). */
export const SECRET_HREF = "/send#secret";
