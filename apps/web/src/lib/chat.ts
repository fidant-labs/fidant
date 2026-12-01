/** A send page opened from a chat (decision 0032): `hash` itself when it is `#chat` or `#chat.` and a target, else "". */
export function chatMarker(hash: string): string {
  return /^#chat(\..+)?$/s.test(hash) ? hash : "";
}
