// What the server and the pages share about the Slack app: its install (decision 0032, "The install"),
// which the server finishes and the /apps/slack page starts, and the user ID a post target carries.
// Browser-neutral: no Node imports.

/** The app's public client ID, from its Basic Information page in Slack. */
export const SLACK_CLIENT_ID = "9600771733474.12749250429927";

/** Where Slack sends the browser back after Allow or Cancel: the server, never a page. */
export const SLACK_REDIRECT_URI = "https://sto.signal.fidant.se/slack/oauth";

/** The server's path in SLACK_REDIRECT_URI. */
export const SLACK_OAUTH_PATH = new URL(SLACK_REDIRECT_URI).pathname;

/** "Add to Slack": the commands scope only, and the redirect the server sends again with the code. */
export const SLACK_INSTALL_URL = `https://slack.com/oauth/v2/authorize?client_id=${SLACK_CLIENT_ID}&scope=commands&redirect_uri=${encodeURIComponent(SLACK_REDIRECT_URI)}`;

/** Slack's user IDs; a member of an Enterprise Grid org can have one starting with W. */
export const SLACK_USER_ID = /^[UW][A-Z0-9]{2,31}$/;

/** The pages the server sends the browser on to, on PUBLIC_ORIGIN. */
export const SLACK_INSTALLED_PAGE = "/apps/slack/installed";
export const SLACK_NOT_INSTALLED_PAGE = "/apps/slack/not-installed";
