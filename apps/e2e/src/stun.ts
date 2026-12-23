import { readFileSync } from "node:fs";

/**
 * The stun: URL of the local coturn, from the relay list global setup names, for WebKit only.
 * WebKit hides host candidates behind mDNS names, so two of its pages on loopback connect
 * directly only through a STUN reply. fidant.se's relay list has a stun: URL, but the local `loc`
 * relay has no slot left for one (4 URLs at most, FID-857), so the harness adds it (FID-715).
 */
export function loopbackStun(browser: string | undefined): string | undefined {
  const file = process.env.FIDANT_E2E_RELAYS_FILE;
  if (browser !== "webkit" || !file) {
    return undefined;
  }
  return stunOf(JSON.parse(readFileSync(file, "utf8")));
}

/** The stun: URL at the address and port of the list's first turn: UDP URL on 127.0.0.1. */
export function stunOf(list: { urls: string[] }[]): string | undefined {
  const turn = list
    .flatMap((relay) => relay.urls)
    .map((url) => /^turn:(127\.0\.0\.1:\d+)\?transport=udp$/.exec(url))
    .find(Boolean);
  return turn ? `stun:${turn[1]}` : undefined;
}

/**
 * Init script: adds `url` to every peer connection's ICE servers, and drops the relay's turn: UDP
 * URL by name, which the local list also has by address. WebKit sends both from one socket, so the
 * one can take the other's answers and the relay never works (FID-959). Init scripts added after
 * it, such as `watchPeers` in `relay.ts`, wrap it, so they see the app's own config.
 */
export function webkitIceServers(url: string) {
  const Native = globalThis.RTCPeerConnection;
  const byName = /^turn:localhost:\d+\?transport=udp$/;
  const withStun = (config: RTCConfiguration): RTCConfiguration => ({
    ...config,
    iceServers: [
      ...(config.iceServers ?? [])
        .map((server) => ({
          ...server,
          urls: [server.urls].flat().filter((known) => !byName.test(known)),
        }))
        .filter((server) => server.urls.length > 0),
      { urls: url },
    ],
  });
  globalThis.RTCPeerConnection = class extends Native {
    constructor(config: RTCConfiguration = {}) {
      super(withStun(config));
    }
    override setConfiguration(config: RTCConfiguration = {}) {
      super.setConfiguration(withStun(config));
    }
  };
}
