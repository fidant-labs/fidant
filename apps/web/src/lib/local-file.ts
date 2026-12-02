// A file handed to the send page by the `fidant <file>` command (apps/cli).
//
// The command serves the file on 127.0.0.1 and opens the send page with the handoff in its
// fragment (the format is in @fidant/protocol's handoff.ts).
// The fragment never reaches Fidant's server. The page trades the token for a
// session token, which works only from then on and never goes in an address,
// fetches the file from that port with the session token and treats it as the
// file the person chose. The token in the address works once (decision 0042).

import {
  HANDOFF_FILE,
  HANDOFF_NAME_HEADER,
  HANDOFF_SESSION,
  HANDOFF_TOKEN_PATTERN,
  type LocalHandoff,
} from "@fidant/protocol";

/**
 * Fetches the handed-over file: trades the address's token for a session token once, then asks
 * for the file with that. Rejects when the command isn't running or refuses.
 */
export async function fetchLocalFile(
  handoff: LocalHandoff,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<File> {
  const ask = async (path: string, token: string) => {
    const res = await fetcher(`http://127.0.0.1:${handoff.port}${path}`, {
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: signal ?? null,
    });
    if (!res.ok) {
      throw new Error(`the command answered ${res.status}`);
    }
    return res;
  };
  const session = await (await ask(HANDOFF_SESSION, handoff.token)).text();
  if (!HANDOFF_TOKEN_PATTERN.test(session)) {
    throw new Error("the command sent no session token");
  }
  const res = await ask(HANDOFF_FILE, session);
  const name = decodeURIComponent(res.headers.get(HANDOFF_NAME_HEADER) ?? "");
  if (!name) {
    throw new Error("the command sent no file name");
  }
  return new File([await res.blob()], name);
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
