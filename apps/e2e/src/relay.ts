import { readFile } from "node:fs/promises";
import type { Page, PlaywrightWorkerArgs } from "@playwright/test";
import { type Actor, expect } from "./fixtures.ts";
import { coturnLog, serverStdoutLog } from "./paths.ts";

// What the relay specs share: the run logs they read since a test started, the wait for the
// local relay `loc` and an actor whose peer connections may use only the relay.

/** What a run log has written since `start` bytes. */
export const since = async (file: string, start: number) => (await readFile(file)).subarray(start);
export const sizeOf = async (file: string) =>
  (await readFile(file).catch(() => Buffer.alloc(0))).length;
/** Whether the server logged `line` since `start` bytes. */
export const logged = async (start: number, line: string) =>
  (await since(serverStdoutLog, start)).toString().split("\n").includes(line);
/** coturn's successful allocations since `start` bytes, without the server's relay checks. */
export const allocations = async (start: number) =>
  (await since(coturnLog, start))
    .toString()
    .split("\n")
    .filter((line) => line.includes("ALLOCATE processed, success"))
    .filter((line) => !/user <\d+:probe>/.test(line));

/** The server's log lines since `start` bytes that report a connection's path. */
export const reportedPaths = async (start: number) =>
  (await since(serverStdoutLog, start))
    .toString()
    .split("\n")
    .filter((line) => line.startsWith('{"event":"path"'));

/** Waits until the server reports the local relay `loc` up; it checks it at startup and after every restart. */
export async function relayUp(playwright: PlaywrightWorkerArgs["playwright"]): Promise<void> {
  const request = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  const status = `${process.env.FIDANT_E2E_BASE_URL}/relay-status`;
  await expect
    .poll(async () => (await request.get(status)).json(), { timeout: 15_000 })
    .toContainEqual({ id: "loc", up: true });
  await request.dispose();
}

export type Transport = "udp" | "tcp";

/**
 * Init script: keeps every peer connection's ICE URLs and states, and, once it connects, the type
 * and relay protocol of its selected local candidate (`relay/udp`, `host/` and so on). With a
 * `relay` transport it allows only relay candidates, from the `turn:` URLs for that transport, also
 * when the app adds the relay later through setConfiguration.
 */
export function watchPeers(relay: Transport | null) {
  delete (globalThis as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  const Native = globalThis.RTCPeerConnection;
  const urls: string[] = [];
  const states: string[] = [];
  const paths: string[] = [];
  Object.assign(globalThis, { iceUrls: urls, peerStates: states, relayPaths: paths });
  const watched = (config: RTCConfiguration): RTCConfiguration => {
    for (const server of config.iceServers ?? []) {
      urls.push(...[server.urls].flat());
    }
    const iceServers = (config.iceServers ?? [])
      .map((server) => ({
        ...server,
        urls: [server.urls]
          .flat()
          .filter((url) => url.startsWith("turn:") && url.endsWith(`?transport=${relay}`)),
      }))
      .filter((server) => server.urls.length > 0);
    return relay ? { ...config, iceServers, iceTransportPolicy: "relay" } : config;
  };
  globalThis.RTCPeerConnection = class extends Native {
    constructor(config: RTCConfiguration = {}) {
      super(watched(config));
      states.push(this.connectionState);
      this.addEventListener("connectionstatechange", async () => {
        states.push(this.connectionState);
        if (this.connectionState !== "connected") {
          return;
        }
        const reports = [...(await this.getStats()).values()];
        const pairId = reports.find((r) => r.type === "transport")?.selectedCandidatePairId;
        const pair = reports.find((r) => r.id === pairId);
        const local = reports.find((r) => r.id === pair?.localCandidateId);
        paths.push(`${local?.candidateType}/${local?.relayProtocol ?? ""}`);
      });
    }
    override setConfiguration(config: RTCConfiguration = {}) {
      super.setConfiguration(watched(config));
    }
  };
}

/** A list the page's peer connections kept (see `watchPeers`). */
export const peerList = (page: Page, key: "iceUrls" | "peerStates" | "relayPaths") =>
  page.evaluate((k) => (globalThis as Record<string, unknown>)[k] as string[] | undefined, key);

/**
 * Opens an actor whose peer connections may only use relay candidates reached over `transport`,
 * and keeps their ICE URLs.
 */
export async function relayOnly(
  open: (name: string) => Promise<Actor>,
  name: string,
  transport: Transport,
): Promise<Page> {
  const { context, page } = await open(name);
  await context.addInitScript(watchPeers, transport);
  return page;
}
