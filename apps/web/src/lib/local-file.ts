// A file handed to the send page by the `fidant <file>` command (apps/cli).
//
// The command serves the file on 127.0.0.1 and opens the send page with the handoff in its
// fragment (the format is in @fidant/protocol's handoff.ts).
// The fragment never reaches Fidant's server. The page trades the token for a
// session token, which works only from then on and never goes in an address,
// fetches the file from that port with the session token and treats it as the
// file the person chose. The token in the address works once (decision 0042).
// When the person picks another file, adds a link or starts a new send first, the page tells the
// command with the session token, so it stops at once instead of waiting (decision 0052).

import {
  HANDOFF_DROP,
  HANDOFF_FILE,
  HANDOFF_NAME_HEADER,
  HANDOFF_SESSION,
  HANDOFF_TOKEN_PATTERN,
  type LocalHandoff,
} from "@fidant/protocol";

/** A handoff on its way, from `startLocalHandoff`. */
export interface LocalHandoffHandle {
  /** The handed-over file. Rejects when the command isn't running or refuses, or after `drop` or `close`. */
  readonly file: Promise<File>;
  /**
   * The person acted first: cancels the file fetch and tells the command, at most once, once the
   * trade has answered a session token. Does nothing once the file was taken or the fetch failed.
   */
  drop(): void;
  /** The page closes: cancels the trade and the file fetch, and tells the command nothing. */
  close(): void;
  /** Whether `drop` ended the handoff. */
  readonly dropped: boolean;
}

/**
 * Starts fetching the handed-over file: trades the address's token for a session token once, then
 * asks for the file with that. The trade listens only to `close`, so a trade on its way when the
 * person acts still yields the session token that the drop request needs.
 */
export function startLocalHandoff(
  handoff: LocalHandoff,
  fetcher: typeof fetch = fetch,
): LocalHandoffHandle {
  // No closure keeps `handoff`: the handle outlives the handoff, and the address token in it must
  // not. run() takes the token once, for the trade.
  const port = handoff.port;
  let address: string | undefined = handoff.token;
  const url = (path: string) => `http://127.0.0.1:${port}${path}`;
  const init = (token: string): RequestInit => ({
    headers: { authorization: `Bearer ${token}` },
    cache: "no-store",
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  // close() cancels the trade; drop() or close() cancels the file fetch.
  const closing = new AbortController();
  const fetching = new AbortController();
  // The session token, kept only while the file is fetched or until the drop request is sent
  // (decision 0052). The handle outlives the handoff, so every end clears it.
  let session: string | undefined;
  let dropped = false;
  let closed = false;
  // The file was taken or the fetch failed: nothing is left to tell the command.
  let over = false;

  const tell = () => {
    if (closed || !session) {
      return;
    }
    const token = session;
    // Cleared here, so the drop request goes at most once.
    session = undefined;
    // Fire and forget: an older command answers 404 and a stopped one none (0052).
    void (async () => fetcher(url(HANDOFF_DROP), init(token)))().catch(() => {});
  };

  const ask = async (path: string, token: string, signal: AbortSignal) => {
    const res = await fetcher(url(path), { ...init(token), signal });
    if (!res.ok) {
      throw new Error(`the command answered ${res.status}`);
    }
    return res;
  };

  // Synchronous, so no paused frame of run() keeps the address token while the file downloads.
  const trade = () => {
    const token = address ?? "";
    address = undefined;
    return ask(HANDOFF_SESSION, token, closing.signal);
  };

  const run = async () => {
    const traded = await (await trade()).text();
    if (!HANDOFF_TOKEN_PATTERN.test(traded)) {
      throw new Error("the command sent no session token");
    }
    session = traded;
    if (dropped) {
      tell();
      throw new Error("the person acted first");
    }
    const res = await ask(HANDOFF_FILE, traded, fetching.signal);
    const name = decodeURIComponent(res.headers.get(HANDOFF_NAME_HEADER) ?? "");
    if (!name) {
      throw new Error("the command sent no file name");
    }
    return new File([await res.blob()], name);
  };

  const file = run().then(
    (taken) => {
      over = true;
      session = undefined;
      return taken;
    },
    (error: unknown) => {
      over = true;
      session = undefined;
      throw error;
    },
  );

  return {
    file,
    drop() {
      if (dropped || over || closed) {
        return;
      }
      dropped = true;
      fetching.abort(new Error("the person acted first"));
      // Still trading: run() tells the command once the trade answers.
      tell();
    },
    close() {
      closed = true;
      session = undefined;
      closing.abort(new Error("the send page closed"));
      fetching.abort(new Error("the send page closed"));
    },
    get dropped() {
      return dropped;
    },
  };
}

/** Safari, like every WebKit browser, blocks http://127.0.0.1 from an https page as mixed content (0048). */
export const blocksLoopback = (vendor: string = navigator.vendor): boolean =>
  vendor.startsWith("Apple");

/**
 * Whether a handed-over file may become the chosen file. Not once the person has acted: a file
 * they picked, a link they added or a new send they started wins, and a late handoff never
 * replaces a file that links already use.
 */
export function takesHandoff(state: {
  aborted: boolean;
  hasRecipients: boolean;
  hasFile: boolean;
}): boolean {
  return !state.aborted && !state.hasRecipients && !state.hasFile;
}
