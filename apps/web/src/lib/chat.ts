/** A send page opened from a chat (decision 0032): `hash` itself when it is `#chat` or `#chat.` and a target, else "". */
export function chatMarker(hash: string): string {
  return /^#chat(\..+)?$/s.test(hash) ? hash : "";
}

/**
 * A send page's fragment (decision 0110): `#file` or `#secret`, the item it opens with, then `.` and
 * a `#chat` marker without its `#`; or a marker alone. `chat` is the marker, as chatMarker gives it.
 */
export function sendFragment(hash: string): { item: "file" | "secret" | undefined; chat: string } {
  const match = /^#(file|secret)(?:\.(.*))?$/s.exec(hash);
  if (!match) {
    return { item: undefined, chat: chatMarker(hash) };
  }
  const item = match[1] === "secret" ? "secret" : "file";
  return { item, chat: match[2] === undefined ? "" : chatMarker(`#${match[2]}`) };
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
