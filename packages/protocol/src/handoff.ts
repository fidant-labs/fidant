// The format of the handoff between the `fidant --browser <file>` command (apps/cli) and the send
// page (apps/web), in one place (decisions 0040 and 0042).
//
// The command serves one file on 127.0.0.1 and opens the send page with
// `#local=<port>.<token>`. The page trades that token for a session token at GET /session, then
// fetches GET /file with it, whose answer names the file in a header. When the person picks
// another file first, the page tells the command with GET /drop and the session token (decision
// 0050). Both tokens are HANDOFF_TOKEN_BYTES random bytes as unpadded base64url. Browser-neutral:
// no Node imports.

/** The send page the command opens. */
export const HANDOFF_PAGE = "/send/file";
/**
 * Its Swedish twin, which the page's own script sends a Swedish browser to, with the fragment, so
 * the command's address can end up here. Apps/web's `SWEDISH_PATHS` names it too, and a test
 * checks the two agree.
 */
export const HANDOFF_PAGE_SV = "/sv/skicka/fil";
/** The pages whose answer may connect to the command on 127.0.0.1. */
export const HANDOFF_PAGES: readonly string[] = [HANDOFF_PAGE, HANDOFF_PAGE_SV];
/** The command's path that trades the address token for a session token. */
export const HANDOFF_SESSION = "/session";
/** The command's path that answers the file to the session token. */
export const HANDOFF_FILE = "/file";
/** The command's path that the page tells, with the session token, that it took another file. */
export const HANDOFF_DROP = "/drop";
/** The header that names the file, URI-encoded. */
export const HANDOFF_NAME_HEADER = "x-fidant-name";
/** The start of the fragment that carries the handoff. */
export const HANDOFF_FRAGMENT = "#local=";
/** Random bytes in each token. */
export const HANDOFF_TOKEN_BYTES = 32;

/** 32 bytes as unpadded base64url are 43 characters. */
const TOKEN = "[A-Za-z0-9_-]{43}";

/** A whole token, the address token or a session token. */
export const HANDOFF_TOKEN_PATTERN = new RegExp(`^${TOKEN}$`);

const FRAGMENT = new RegExp(`^${HANDOFF_FRAGMENT}([1-9]\\d{0,4})\\.(${TOKEN})$`);

export interface LocalHandoff {
  port: number;
  token: string;
}

/** The send page's address with the handoff in its fragment. */
export function handoffUrl(origin: string, port: number, token: string): string {
  return `${origin}${HANDOFF_PAGE}${HANDOFF_FRAGMENT}${port}.${token}`;
}

/** The handoff in a page's fragment, or undefined when it holds none. */
export function parseHandoffFragment(hash: string): LocalHandoff | undefined {
  const match = FRAGMENT.exec(hash);
  const port = Number(match?.[1]);
  if (!match?.[2] || port > 65535) {
    return undefined;
  }
  return { port, token: match[2] };
}
