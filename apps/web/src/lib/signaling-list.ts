/** The address the build named, or the signaling endpoint of the host that served the page. */
export function signalingUrl(built: string, host: string): string {
  return built || `wss://${host}/signal`;
}

declare const __SIGNALING_URL__: string;

/** The signaling endpoint the build named, else the one on the server that served this page. */
export function defaultSignalingUrl(): string {
  return signalingUrl(__SIGNALING_URL__, location.host);
}
