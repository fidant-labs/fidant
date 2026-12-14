// The app's pages, and the link to the send page's secret box.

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

/** The send page with the secret box shown and focused (decision 0110). */
export const SECRET_HREF = "/send#secret";
