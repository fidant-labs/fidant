// The word matcher behind Terms in Drawing.tsx, apart from the JSX so a unit test can run it.

/** Technical words, longest first, and their entry on /how/tech, or on /how/relay for the relay words. The same in every language. */
export const TERMS: ReadonlyArray<readonly [string, string]> = [
  ["HKDF-SHA-256", "/how/tech#hkdf"],
  ["AES-256-GCM", "/how/tech#aes"],
  ["SHA-256", "/how/tech#sha"],
  ["WebRTC", "/how/tech#webrtc"],
  ["WebSocket", "/how/tech#websocket"],
  ["STUN", "/how/tech#stun"],
  ["TURN", "/how/tech#turn"],
  ["DTLS", "/how/tech#dtls"],
  ["Padmé", "/how/tech#padme"],
  ["HMAC", "/how/tech#hmac"],
  ["nonce", "/how/tech#nonce"],
  // Words for the relay link to its step; the lookahead below keeps "relä" out of "reläet".
  ["relay", "/how/relay"],
  ["Relay", "/how/relay"],
  ["reläet", "/how/relay"],
  ["Reläet", "/how/relay"],
  ["relä", "/how/relay"],
  ["Relä", "/how/relay"],
];
// The words hold no regex characters. A word on its own or starting a compound ("STUN-tjänst"),
// never part of an address such as limit@relay.fidant.se.
export const TERM = new RegExp(
  `(?<![\\w@.-])(${TERMS.map(([word]) => word).join("|")})(?![\\wåäö]|\\.\\w)`,
  "g",
);

export type TermPart = string | { word: string; href: string; index: number };

/**
 * The text in pieces: plain strings and the first mention of each linked word, except `skip` (an id
 * on /how/tech) and a link to the page shown (`here`).
 */
export function termParts(
  text: string,
  { skip, here }: { skip?: string | undefined; here?: string | undefined } = {},
): TermPart[] {
  const seen = new Set<string>();
  const parts: TermPart[] = [];
  let last = 0;
  for (const match of text.matchAll(TERM)) {
    const [word = ""] = match.slice(1);
    const href = TERMS.find(([term]) => term === word)?.[1];
    if (!href || href === `/how/tech#${skip}` || href === here || seen.has(href)) {
      continue;
    }
    seen.add(href);
    parts.push(text.slice(last, match.index), { word, href, index: match.index });
    last = match.index + word.length;
  }
  parts.push(text.slice(last));
  return parts;
}
