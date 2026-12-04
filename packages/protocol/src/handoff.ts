// The format of the handoff between the `fidant --browser <file>` command (apps/cli) and the send
// page (apps/web), in one place (decisions 0040 and 0042).
//
// The command serves one file on 127.0.0.1 and opens the send page with
// `#local=<port>.<token>`. The page trades that token for a session token at GET /session, then
// opens GET /hold with it, whose answer names the file and its size in headers and lasts as long
// as the page holds the file. While it is open, the page reads the file range by range with
// GET /file and one `Range: bytes=a-b` of at most HANDOFF_MAX_RANGE bytes (decision 0083). When
// the person picks another file first, the page tells the command with GET /drop and the session
// token (decision 0052). Both tokens are HANDOFF_TOKEN_BYTES random bytes as unpadded base64url.
// Browser-neutral: no Node imports.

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
/**
 * The command's path that the page holds open, with the session token, for as long as it holds
 * the file. Its answer names the file and its size, and closing it lets go of the file.
 */
export const HANDOFF_HOLD = "/hold";
/** The command's path that answers one range of the file to the session token. */
export const HANDOFF_FILE = "/file";
/** The command's path that the page tells, with the session token, that it took another file. */
export const HANDOFF_DROP = "/drop";
/** The header that names the file, URI-encoded. */
export const HANDOFF_NAME_HEADER = "x-fidant-name";
/** The header that gives the file's size in bytes, in decimal, on the hold's answer. */
export const HANDOFF_SIZE_HEADER = "x-fidant-size";
/**
 * The most bytes one GET /file may ask for. Equal to `HASH_SLICE_BYTES` in @fidant/transfer, the
 * largest slice the send code reads, which a test there checks; protocol doesn't import transfer.
 */
export const HANDOFF_MAX_RANGE = 4 * 1024 * 1024;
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

/** One range of bytes, `start` to `end` inclusive. */
export interface HandoffRange {
  start: number;
  end: number;
}

/** A decimal number with no sign and no leading zero, short enough to stay a safe integer. */
const DECIMAL = "(0|[1-9]\\d{0,15})";
const RANGE = new RegExp(`^bytes=${DECIMAL}-${DECIMAL}$`);
const CONTENT_RANGE = new RegExp(`^bytes ${DECIMAL}-${DECIMAL}/${DECIMAL}$`);

function checkRange(start: number, end: number): void {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) {
    throw new RangeError(`not a range of bytes: ${start}-${end}`);
  }
}

/** The `Range` header for bytes `start` to `end` inclusive. */
export function formatHandoffRange(start: number, end: number): string {
  checkRange(start, end);
  return `bytes=${start}-${end}`;
}

/** The `Content-Range` header for bytes `start` to `end` inclusive of a file of `size` bytes. */
export function formatHandoffContentRange(start: number, end: number, size: number): string {
  checkRange(start, end);
  if (!Number.isSafeInteger(size) || end >= size) {
    throw new RangeError(`not a range of a ${size}-byte file: ${start}-${end}`);
  }
  return `bytes ${start}-${end}/${size}`;
}

/**
 * The range a `Range` header asks for in a file of `size` bytes, or null unless it is exactly one
 * `bytes=a-b` with `0 <= a <= b < size` and at most HANDOFF_MAX_RANGE bytes. Suffix and open
 * ranges, several ranges, spaces, signs and leading zeros are all refused: the page sends only
 * what formatHandoffRange makes.
 */
export function parseHandoffRange(
  header: string | null | undefined,
  size: number,
): HandoffRange | null {
  const match = RANGE.exec(header ?? "");
  if (!match || !Number.isSafeInteger(size)) {
    return null;
  }
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start > end ||
    end >= size ||
    end - start + 1 > HANDOFF_MAX_RANGE
  ) {
    return null;
  }
  return { start, end };
}

/**
 * The range and size a `Content-Range` header gives, or null unless it is exactly
 * `bytes a-b/size` with `0 <= a <= b < size`. The page compares it with what it asked for.
 */
export function parseHandoffContentRange(
  header: string | null | undefined,
): (HandoffRange & { size: number }) | null {
  const match = CONTENT_RANGE.exec(header ?? "");
  if (!match) {
    return null;
  }
  const start = Number(match[1]);
  const end = Number(match[2]);
  const size = Number(match[3]);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    !Number.isSafeInteger(size) ||
    start > end ||
    end >= size
  ) {
    return null;
  }
  return { start, end, size };
}
