import { signalingUrlFrom } from "@fidant/transfer/signaling-list";

/** The relays' turn: and turns: URLs, from the server's relay list (apps/server/relays.json). */
function relayUrlsFrom(text: string): string[] {
  return (JSON.parse(text) as { urls: string[] }[])
    .flatMap((relay) => relay.urls)
    .filter((url) => !url.startsWith("stun:"));
}

/**
 * What a build takes from its signaling list and its server's relay list: the page's address, the
 * file it publishes at /signals.json, and the relay URLs its pages take. A build without a
 * signaling list, for a local stack, takes any relay its own server names.
 */
export function buildSignals(
  text: string | undefined,
  relays: () => string,
): { url: string; file: string | undefined; relays: string[] | undefined } {
  if (text === undefined) {
    return { url: "", file: undefined, relays: undefined };
  }
  return { url: signalingUrlFrom(text), file: text, relays: relayUrlsFrom(relays()) };
}

/** The address the build named, or the signaling endpoint of the host that served the page. */
export function signalingUrl(built: string, host: string): string {
  return built || `wss://${host}/signal`;
}

declare const __SIGNALING_URL__: string;
declare const __RELAY_URLS__: string[] | null;

/** The only relay URLs these pages take from the signaling server, when the build knew them. */
export function namedRelayUrls(): readonly string[] | undefined {
  return __RELAY_URLS__ ?? undefined;
}

/** The signaling endpoint the build named, else the one on the server that served this page. */
export function defaultSignalingUrl(): string {
  return signalingUrl(__SIGNALING_URL__, location.host);
}
