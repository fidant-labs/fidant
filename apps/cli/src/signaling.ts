// Finds the signaling server the origin's pages use. A release build publishes
// its checked signaling list at /signals.json; a build without one (the local
// server) answers 404 there, and its pages connect to their own host's /signal.
// The request carries nothing but the path.

import { signalingUrlFrom } from "@fidant/transfer/signaling-list";
import signals from "../../web/signals.json" with { type: "json" };
import { errorCode, reachProblem } from "./reach.ts";

const SIGNALS_PATH = "/signals.json";
/** Far above any real list; a bigger answer is not one. */
export const MAX_SIGNALS_BYTES = 64 * 1024;
const TIMEOUT_MS = 10_000;

type Signaling = { url: string } | { problem: string };

/** The signaling server a run connects to, and what it takes from it. */
export type SignalingServer = {
  /** Like wss://fidant.se/signal: the one the origin's pages use, unless --signaling names another. */
  signalingUrl: string;
  /** The only relay and STUN URLs taken from it, or undefined to take any (0167, 0185). */
  relayUrls: readonly string[] | undefined;
};

/**
 * The relays the origin's pages name in /cli.json. A server `named` with --signaling has relays of
 * its own, which they don't name.
 */
export function relaysOf(
  floor: { relays?: string[] | undefined },
  named: string | undefined,
): SignalingServer["relayUrls"] {
  return named ? undefined : floor.relays;
}

/**
 * The address when the origin publishes no list. fidant.se's pages, served from
 * the CDN since the cutover, use the committed list's first entry, even before a
 * release has uploaded /signals.json; any other origin's pages use its own /signal.
 */
export function fallbackSignaling(origin: string): string {
  const pages = signals[0]?.url;
  return origin === "https://fidant.se" && pages ? pages : `wss://${new URL(origin).host}/signal`;
}

const useFlag = "Name the signaling server with --signaling wss://<host>/signal.";

/** The body's bytes, or undefined when there are more than `cap`. Throws when the read fails. */
export async function readCapped(
  response: Response,
  cap: number = MAX_SIGNALS_BYTES,
): Promise<Uint8Array | undefined> {
  const declared = Number(response.headers.get("content-length"));
  if (declared > cap) {
    await response.body?.cancel();
    return undefined;
  }
  if (!response.body) {
    return new Uint8Array();
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > cap) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** The address the origin's pages use for signaling, or why it can't be found. */
export async function findSignaling(
  origin: string,
  fetcher: typeof fetch = fetch,
): Promise<Signaling> {
  const where = `${origin}${SIGNALS_PATH}`;
  try {
    const response = await fetcher(where, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
      await response.body?.cancel();
      return { problem: `${where} redirects elsewhere. ${useFlag}` };
    }
    if (response.status === 404) {
      await response.body?.cancel();
      return { url: fallbackSignaling(origin) };
    }
    if (response.status !== 200) {
      await response.body?.cancel();
      return { problem: `${where} answered ${response.status}. ${useFlag}` };
    }
    const bytes = await readCapped(response);
    if (bytes === undefined) {
      return { problem: `${where} is larger than 64 KiB. ${useFlag}` };
    }
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return { problem: `${where}: The signaling list is not UTF-8. ${useFlag}` };
    }
    try {
      return { url: signalingUrlFrom(text) };
    } catch (error) {
      return { problem: `${where}: ${(error as Error).message} ${useFlag}` };
    }
  } catch (error) {
    return { problem: reachProblem(origin, errorCode(error)) };
  }
}
