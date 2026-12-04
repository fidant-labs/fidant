/** A send page opened from a chat (decision 0032): `hash` itself when it is `#chat` or `#chat.` and a target, else "". */
export function chatMarker(hash: string): string {
  return /^#chat(\..+)?$/s.test(hash) ? hash : "";
}

const cardName = (channel: string, n: number) => (n === 1 ? channel : `${channel} (${n})`);

/** The name for the next card made for `channel`: `#general`, else the lowest free `#general (2)`, `#general (3)` and on. */
export function nextChannelCard(channel: string, taken: readonly string[]): string {
  let n = 1;
  while (taken.includes(cardName(channel, n))) {
    n++;
  }
  return cardName(channel, n);
}
