import { signalingUrlFrom } from "@fidant/transfer/signaling-list";

/** What a build takes from its signaling list: the page's address, and the file it publishes at /signals.json. */
export function buildSignals(text: string | undefined): { url: string; file: string | undefined } {
  if (text === undefined) {
    return { url: "", file: undefined };
  }
  return { url: signalingUrlFrom(text), file: text };
}

/** The address the build named, or the signaling endpoint of the host that served the page. */
export function signalingUrl(built: string, host: string): string {
  return built || `wss://${host}/signal`;
}

declare const __SIGNALING_URL__: string;

/** The signaling endpoint the build named, else the one on the server that served this page. */
export function defaultSignalingUrl(): string {
  return signalingUrl(__SIGNALING_URL__, location.host);
}
