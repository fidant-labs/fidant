// Reads the send link that `fidant receive` opens (0146 points 1 to 3): from a hidden prompt on the
// terminal, or from a pipe or a file. The part after "#" is the link's key, so nothing written here
// holds any part of what was typed, except the origin of a link that is whole but for another one.

import { type Link, parseRecipientLocation } from "@fidant/transfer/link";
import { promptSecret, readSecretStream, type SecretPromptIo } from "./secret-input.ts";

/** The prompt, on stderr. */
export const LINK_PROMPT = "Send link (not shown; paste it and press Enter): ";

/** The refusal for anything that isn't exactly one send link. */
export const NOT_A_SEND_LINK =
  "That isn't a send link. Give one link, whole, like https://fidant.se/r/<id>#<key>.";

/** The refusal for a link that Fidant emailed: it needs a code sent to the recipient (FID-380). */
export const EMAILED_LINK =
  "That link came by email and needs a code, which the CLI can't ask for: open it in a browser.";

/** The most bytes read from a pipe: far more than a link, and white space around it, takes. */
export const MAX_LINK_BYTES = 4096;

export type SendLink = Pick<Link, "linkId" | "secret">;

/**
 * Reads `text`, trimmed, as exactly `<origin>/r/<link ID>#<secret>`, or says why it can't.
 * `origin` is the one this run uses, as `URL.origin` writes it.
 */
export function parseSendLink(text: string, origin: string): SendLink | { problem: string } {
  const typed = text.trim();
  const url = URL.parse(typed);
  const link = url && parseRecipientLocation(url);
  // The URL parser drops line breaks and rewrites much else, so what was typed has to be what it
  // read: no user, password or query. A host is lower case then, so it can't be a misplaced key.
  if (!link || url.protocol !== "https:" || typed !== `${url.origin}/r/${link.linkId}${url.hash}`) {
    return { problem: NOT_A_SEND_LINK };
  }
  if (link.mark !== undefined) {
    return { problem: EMAILED_LINK };
  }
  if (url.origin !== origin) {
    return {
      problem: `The send link is for ${url.origin}, not ${origin}: pass --origin ${url.origin} to receive from it.`,
    };
  }
  return { linkId: link.linkId, secret: link.secret };
}

/** Reads the link from a stream, to its end or until it has given more than MAX_LINK_BYTES. */
export async function readSendLink(
  stream: Parameters<typeof readSecretStream>[0],
  origin: string,
): Promise<SendLink | { problem: string }> {
  const bytes = await readSecretStream(stream, MAX_LINK_BYTES);
  return bytes
    ? parseSendLink(new TextDecoder().decode(bytes), origin)
    : { problem: NOT_A_SEND_LINK };
}

/** Asks for the link on the terminal, with nothing typed shown, again after each refusal. */
export async function promptSendLink(
  origin: string,
  io: Partial<SecretPromptIo> = {},
): Promise<ReturnType<typeof parseSendLink> | { cancelled: "ctrl-c" | "eof" | "aborted" }> {
  const result = await promptSecret({
    ...io,
    prompt: LINK_PROMPT,
    check: (text) => {
      const read = parseSendLink(text, origin);
      return "problem" in read ? read.problem : undefined;
    },
  });
  return "cancelled" in result ? result : parseSendLink(result.text, origin);
}
